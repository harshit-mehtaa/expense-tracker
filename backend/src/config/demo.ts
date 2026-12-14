import { DEMO_EMAIL } from './demoAccount';

export { DEMO_EMAIL, DEMO_PASSWORD } from './demoAccount';

/**
 * The demo account: one MEMBER in the family's own database, at the fixed address
 * DEMO_EMAIL, filled with made-up data by `npm run seed:demo`. While it exists, the
 * sign-in page shows its email and password.
 *
 * Because anyone who can reach the sign-in page can use it, it is read-only: a member
 * may otherwise rename, merge or delete the family's shared categories. The guard keys
 * on the fixed address, so no setting can turn it off; admins cannot give that address
 * to anyone else, change the demo's address, or change its role (see adminService).
 */

/** Whether `email` is the demo account's address, ignoring case and spaces. */
export function isDemoEmail(email: string | null | undefined): boolean {
  return typeof email === 'string' && email.trim().toLowerCase() === DEMO_EMAIL;
}

/**
 * The few writes the demo account may still make: its own monthly net-worth snapshot
 * (Home records it on first sight), and loan calculators that POST their inputs but save
 * nothing. Signing in, refreshing and signing out never pass through requireAuth.
 */
const DEMO_ALLOWED_WRITES: RegExp[] = [
  /^POST \/api\/snapshots\/net-worth$/,
  /^POST \/api\/loans\/derive$/,
  /^POST \/api\/loans\/[^/]+\/prepayment-simulation$/,
  /^POST \/api\/loans\/[^/]+\/(prepayments|rate-changes)\/preview$/,
];

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Whether the demo account may make this request. `path` has no query string. */
export function demoMayRequest(method: string, path: string): boolean {
  if (READ_METHODS.has(method)) return true;
  const line = `${method} ${path.replace(/\/+$/, '')}`;
  return DEMO_ALLOWED_WRITES.some((re) => re.test(line));
}
