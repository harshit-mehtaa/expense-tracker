import { isIP } from 'node:net';

/**
 * How the Activity log files and describes an audit row. Kept pure and in one place:
 * `recordAuditLog` stores the kind it computes here, so the Activity filter (an equality
 * on the stored column) and the label it shows can never disagree.
 *
 * The rules are applied when a row is written, and the stored columns are never
 * recomputed. The 20261211120000_activity_log migration backfilled older rows with the
 * same rules in SQL, so a change to kindOf or subjectUserOf leaves existing rows as they
 * were: ship it with a migration that rewrites them to match.
 */

export const ACTIVITY_KINDS = ['CHANGE', 'IMPORT', 'EXPORT', 'ACCESS', 'SECURITY', 'BACKUP', 'AUTOMATIC'] as const;
export type ActivityKind = (typeof ACTIVITY_KINDS)[number];

/**
 * Sign-in events. Written by the auth service; all of them are Security. SESSION_REPLAY
 * has no writer yet: it waits on a record of rotated tokens, without which a reused token
 * cannot be told apart from a password change or a second tab.
 */
export const AUTH_ACTIONS = ['SIGN_IN', 'SIGN_IN_FAILED', 'SIGN_OUT', 'PASSWORD_CHANGED', 'SESSION_REPLAY'] as const;
export type AuthAction = (typeof AUTH_ACTIONS)[number];

const AUTH_ACTION_SET: ReadonlySet<string> = new Set(AUTH_ACTIONS);

/** The entity id a failed sign-in is filed under when no account has the address. */
export const UNKNOWN_ACCOUNT_ID = 'unknown';

/** Ordered rules: the first that matches decides. Anything new falls through to Change. */
export function kindOf(row: { entityType: string; action: string; performedByUserId: string | null }): ActivityKind {
  if (AUTH_ACTION_SET.has(row.action)) return 'SECURITY';
  if (row.entityType === 'DatabaseBackup') return 'BACKUP';
  if (row.action === 'EXPORT') return 'EXPORT';
  if (row.entityType === 'BankStatementImport') return 'IMPORT';
  if (row.entityType === 'User') return 'ACCESS';
  if (row.performedByUserId === null) return 'AUTOMATIC';
  return 'CHANGE';
}

function ownerIn(snapshot: unknown): string | null {
  if (snapshot === null || typeof snapshot !== 'object') return null;
  const userId = (snapshot as { userId?: unknown }).userId;
  return typeof userId === 'string' ? userId : null;
}

/**
 * Whose account or data a row concerns, so a member's Activity shows what was done to
 * them as well as what they did: the user a User row is about (sign-ins included), else
 * the owner named in the snapshot. Family-wide rows (categories, backups) have none.
 */
export function subjectUserOf(row: { entityType: string; entityId: string; newValue?: unknown; oldValue?: unknown }): string | null {
  if (row.entityType === 'User') return row.entityId === UNKNOWN_ACCOUNT_ID ? null : row.entityId;
  return ownerIn(row.newValue) ?? ownerIn(row.oldValue);
}

// Order matters: Edge and Opera also say "Chrome", Chrome also says "Safari".
const BROWSERS: [RegExp, string][] = [
  [/\bEdg(e|A|iOS)?\//, 'Edge'],
  [/\bOPR\/|\bOpera\b/, 'Opera'],
  [/\bFirefox\/|\bFxiOS\//, 'Firefox'],
  [/\bChrome\/|\bCriOS\//, 'Chrome'],
  [/\bSafari\//, 'Safari'],
];
const SYSTEMS: [RegExp, string][] = [
  [/\biPhone\b/, 'iPhone'],
  [/\biPad\b/, 'iPad'],
  [/\bAndroid\b/, 'Android'],
  [/\bWindows\b/, 'Windows'],
  [/\bMac OS X\b|\bMacintosh\b/, 'Mac'],
  [/\bLinux\b|\bX11\b/, 'Linux'],
];

/**
 * "Chrome · Windows": the only part of a user agent the log keeps. The raw string is
 * long, attacker-supplied and a fingerprint, so it is never stored. Informational only:
 * a user agent can say anything.
 */
export function deviceLabel(userAgent: string | undefined): string | null {
  if (!userAgent) return null;
  const browser = BROWSERS.find(([re]) => re.test(userAgent))?.[1] ?? 'Other browser';
  const system = SYSTEMS.find(([re]) => re.test(userAgent))?.[1] ?? 'Other device';
  return `${browser} · ${system}`;
}

/**
 * The eight groups of an IPv6 address, "::" filled in and each written without leading
 * zeros. An embedded IPv4 tail ("64:ff9b::1.2.3.4") counts as the two groups it is.
 */
function ipv6Groups(ip: string): string[] {
  const address = ip.split('%')[0]; // drop a zone id ("fe80::1%eth0")
  const spread = (part: string) =>
    part === '' ? [] : part.split(':').flatMap((g) => (g.includes('.') ? ['0', '0'] : [g]));
  const [head, tail] = address.split('::');
  const left = spread(head);
  const right = tail === undefined ? [] : spread(tail);
  const zeros = Array<string>(8 - left.length - right.length).fill('0');
  return [...left, ...zeros, ...right].map((g) => parseInt(g, 16).toString(16));
}

/**
 * The network part of an address, never the whole of it: IPv4 to its /24
 * ("49.36.12.•"), IPv6 to its first three groups (a /48). IPv6 is expanded first: cut
 * as written, "2a02::5" would keep the whole address. Kept on sign-in rows only.
 */
export function ipPrefix(ip: string | undefined): string | null {
  if (!ip) return null;
  const v4 = ip.startsWith('::ffff:') ? ip.slice(7) : ip;
  if (isIP(v4) === 4) return `${v4.split('.').slice(0, 3).join('.')}.•`;
  if (isIP(ip) === 6) return `${ipv6Groups(ip).slice(0, 3).join(':')}:•`;
  return null;
}
