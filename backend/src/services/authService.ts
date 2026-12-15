import bcrypt from 'bcryptjs';
import { User } from '@prisma/client';
import prisma from '../config/prisma';
import { AppError } from '../utils/AppError';
import { ensureCashAccount } from './accountService';
import {
  AuthPayload,
  authPayloadFor,
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken,
  refreshTokenEmail,
} from '../middleware/auth';
import { recordAuditLog, isNewSignInDevice } from './auditService';
import { isDemoEmail } from '../config/demo';
import { runAsTenant, tenantForEmail } from '../config/tenant';
import { assertDemoAvailable, demoDatabaseExists } from './demoService';
import { UNKNOWN_ACCOUNT_ID, type AuthAction } from './activityRules';

const BCRYPT_ROUNDS = 12;

/**
 * Compared against when no account has the address, so an unknown address costs the same
 * bcrypt work as a wrong password. It must be a well-formed hash at BCRYPT_ROUNDS: bcrypt
 * rejects a malformed one at once, which would answer "no such account" by its speed.
 * It is the hash of random bytes nobody kept, so no password matches it.
 */
const DUMMY_PASSWORD_HASH = '$2a$12$m7Y75WrY10ke/Kgkj75ceOjKzYb2Mg5ZcJJlw.xzMciVFjgk68v7.';
const REFRESH_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
}

/**
 * Validates credentials and returns a token pair + user profile.
 * Throws 401 for invalid credentials (no distinction between wrong email/password).
 */
export async function login(email: string, password: string): Promise<{ tokens: TokenPair; user: User }> {
  // The address decides the database: a demo address signs in to the demo family's.
  const tenant = tenantForEmail(email);
  if (tenant === 'demo') await assertDemoAvailable();
  return runAsTenant(tenant, () => signIn(email, password));
}

async function signIn(email: string, password: string): Promise<{ tokens: TokenPair; user: User }> {
  const user = await prisma.user.findUnique({
    where: { email: email.toLowerCase().trim() },
  });

  // Same bcrypt work whether or not the account exists (see DUMMY_PASSWORD_HASH).
  const passwordToCompare = user?.passwordHash ?? DUMMY_PASSWORD_HASH;
  const isValid = await bcrypt.compare(password, passwordToCompare);

  // Every failure writes exactly one entry, so the known and unknown paths do the same
  // work. Nothing typed is stored: an unknown address is recorded as "unknown".
  if (!user || !isValid) {
    await recordSecurityEvent('SIGN_IN_FAILED', user?.id ?? UNKNOWN_ACCOUNT_ID, null, { reason: user ? 'WRONG_PASSWORD' : 'UNKNOWN_ACCOUNT' });
    throw AppError.unauthorized('Invalid email or password');
  }

  if (!user.isActive) {
    await recordSecurityEvent('SIGN_IN_FAILED', user.id, null, { reason: 'DEACTIVATED' });
    throw AppError.forbidden('Your account has been deactivated');
  }

  const tokens = await createTokenPair(authPayloadFor(user));

  // Update last login timestamp
  await prisma.user.update({
    where: { id: user.id },
    data: { lastLoginAt: new Date() },
  });

  // The demo's password is public, so its sign-ins are anyone's and would only flood the
  // family's activity log.
  if (isDemoEmail(user.email)) return { tokens, user };

  // Checked before this sign-in is written, or the device would always look known.
  const newDevice = await isNewSignInDevice(user.id).catch((err: unknown) => {
    console.error('Could not check the sign-in device:', err);
    return false;
  });
  await recordSecurityEvent('SIGN_IN', user.id, user.id, { newDevice });

  return { tokens, user };
}

/**
 * Rotates the refresh token.
 * Old token is invalidated; new pair issued.
 * Safe for concurrent requests: if old token not found, reject (replay protection).
 */
export async function refreshTokens(oldRefreshToken: string): Promise<TokenPair> {
  // Verify the token is cryptographically valid first
  const payload = verifyRefreshToken(oldRefreshToken);
  // The token is stored in the database of the address it was issued to.
  const tenant = tenantForEmail(payload.email);
  if (tenant === 'demo') await assertDemoAvailable();
  return runAsTenant(tenant, () => rotate(oldRefreshToken, payload));
}

async function rotate(oldRefreshToken: string, payload: AuthPayload): Promise<TokenPair> {
  // A demo account is shared by every visitor, so one visitor's stale tab must not sign
  // all the others out: the replay safety net below is for the family's own accounts.
  const shared = isDemoEmail(payload.email);

  // Then check it exists in the database (rotation invalidation)
  const stored = await prisma.refreshToken.findUnique({
    where: { token: oldRefreshToken },
  });

  if (!stored || stored.expiresAt < new Date()) {
    // If token was already used (not found), it may be a replay attack.
    // Invalidate ALL tokens for this user as a safety measure. Nothing is written to the
    // activity log: a missing token is usually a password change or a second tab, and
    // without a record of rotated tokens a real replay cannot be told apart from those.
    if (!stored && !shared) {
      await prisma.refreshToken.deleteMany({ where: { userId: payload.userId } });
    }
    throw AppError.unauthorized('Refresh token is invalid or expired');
  }

  // Verify user still exists, is active, and has not been soft-deleted
  const user = await prisma.user.findUnique({ where: { id: payload.userId } });
  if (!user || !user.isActive || user.deletedAt) {
    throw AppError.unauthorized('User account is inactive or deleted');
  }

  // Delete old token and issue new pair (rotation).
  // deleteMany returns count=0 if the token was already consumed (concurrent replay).
  // Treat that as an invalid token — nuke all user tokens and reject.
  const deleted = await prisma.refreshToken.deleteMany({ where: { token: oldRefreshToken } });
  if (deleted.count === 0) {
    if (!shared) await prisma.refreshToken.deleteMany({ where: { userId: payload.userId } });
    throw AppError.unauthorized('Refresh token is invalid or expired');
  }

  return createTokenPair(authPayloadFor(user));
}

/**
 * Invalidates the refresh token (logout).
 */
export async function logout(refreshToken: string): Promise<void> {
  // Signature checked first, expiry not: the address picks the database the token is
  // stored in. A token whose signature is not ours is looked for in the family's, as
  // before (it may predate a change of secret).
  const tenant = tenantForEmail(refreshTokenEmail(refreshToken));
  if (tenant === 'demo' && !(await demoDatabaseExists())) return;
  await runAsTenant(tenant, () => signOut(refreshToken));
}

async function signOut(refreshToken: string): Promise<void> {
  const deleted = await prisma.refreshToken.deleteMany({ where: { token: refreshToken } });
  // Only a sign-out that ended a live session is worth a line; a token that was already
  // revoked (a second click, a stale tab) ended nothing.
  if (deleted.count === 0) return;
  // Sign-out needs no access token, so the refresh token is the only word on who it was:
  // record it only when that token is genuinely ours.
  let userId: string | null = null;
  let email: string | undefined;
  try {
    ({ userId, email } = verifyRefreshToken(refreshToken));
  } catch {
    return;
  }
  if (isDemoEmail(email)) return; // see login: the demo's sessions are anyone's
  await recordSecurityEvent('SIGN_OUT', userId, userId);
}

/**
 * Creates a new user (admin-only operation).
 */
export async function createUser(data: {
  name: string;
  email: string;
  password: string;
  role?: 'ADMIN' | 'MEMBER';
  colorTag?: string;
}): Promise<User> {
  const existing = await prisma.user.findUnique({ where: { email: data.email.toLowerCase() } });
  if (existing) {
    throw AppError.conflict('A user with this email already exists');
  }

  const passwordHash = await bcrypt.hash(data.password, BCRYPT_ROUNDS);
  return prisma.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: {
        name: data.name,
        email: data.email.toLowerCase().trim(),
        passwordHash,
        role: data.role ?? 'MEMBER',
        colorTag: data.colorTag,
        mustChangePassword: true,
      },
    });
    await ensureCashAccount(tx, user.id);
    return user;
  });
}

/**
 * Changes a user's password. Verifies the old password first (unless admin reset).
 */
export async function changePassword(
  userId: string,
  newPassword: string,
  oldPassword?: string,
): Promise<void> {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) throw AppError.notFound('User');

  if (oldPassword) {
    const isValid = await bcrypt.compare(oldPassword, user.passwordHash);
    if (!isValid) throw AppError.badRequest('Current password is incorrect');
    // The old password was just verified, so equal strings mean nothing would change.
    // Refuse rather than "succeed": it would sign every device out for no reason.
    if (newPassword === oldPassword) {
      throw AppError.badRequest('New password must be different from your current one');
    }
  }

  const passwordHash = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);
  await prisma.user.update({
    where: { id: userId },
    data: { passwordHash, mustChangePassword: false },
  });

  // Invalidate all refresh tokens (force re-login on all devices)
  await prisma.refreshToken.deleteMany({ where: { userId } });
  await recordSecurityEvent('PASSWORD_CHANGED', userId, userId);
}

// ── Internal helpers ──────────────────────────────────────────────────────────

/**
 * A Security entry for the Activity log. Awaited, so it is written before the response,
 * but never allowed to fail the sign-in (or turn a 401 into a 500).
 */
async function recordSecurityEvent(
  action: AuthAction,
  aboutUserId: string,
  performedByUserId: string | null,
  newValue?: Record<string, unknown>,
): Promise<void> {
  try {
    await recordAuditLog({
      action,
      entityType: 'User',
      entityId: aboutUserId,
      performedByUserId,
      ...(newValue === undefined ? {} : { newValue }),
    });
  } catch (err) {
    console.error(`Could not record ${action} in the activity log:`, err);
  }
}

async function createTokenPair(payload: AuthPayload): Promise<TokenPair> {
  const accessToken = signAccessToken(payload);
  const refreshToken = signRefreshToken(payload);

  await prisma.refreshToken.create({
    data: {
      userId: payload.userId,
      token: refreshToken,
      expiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_MS),
    },
  });

  return { accessToken, refreshToken };
}
