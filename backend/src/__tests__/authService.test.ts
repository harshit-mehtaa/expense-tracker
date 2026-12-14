/**
 * Unit tests for authService.ts.
 *
 * Three mocking layers:
 * 1. prisma (default import) — user, refreshToken models
 * 2. bcryptjs — compare and hash
 * 3. ../middleware/auth — signAccessToken, signRefreshToken, verifyRefreshToken
 *
 * Key security invariant: login always calls bcrypt.compare even when user is null
 * (constant-time comparison to prevent timing attacks).
 *
 * refreshTokens has 6 distinct paths including a concurrent-replay guard
 * (deleteMany returns count=0 → nuke all user tokens).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../config/prisma', () => {
  const mockPrisma = {
    user: {
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    refreshToken: {
      findUnique: vi.fn(),
      create: vi.fn(),
      deleteMany: vi.fn(),
    },
    bankAccount: {
      findFirst: vi.fn(),
      create: vi.fn(),
    },
    $transaction: vi.fn(),
  };
  return { default: mockPrisma, prisma: mockPrisma };
});

vi.mock('../middleware/auth', async (importOriginal) => ({
  // authPayloadFor stays real: which claims a token carries is what these tests check.
  authPayloadFor: (await importOriginal<typeof import('../middleware/auth')>()).authPayloadFor,
  signAccessToken: vi.fn().mockReturnValue('mock-access-token'),
  signRefreshToken: vi.fn().mockReturnValue('mock-refresh-token'),
  verifyRefreshToken: vi.fn().mockReturnValue({ userId: 'u1', email: 'test@x.com', role: 'MEMBER' }),
}));

vi.mock('../services/auditService', () => ({
  recordAuditLog: vi.fn(),
  isNewSignInDevice: vi.fn(),
}));

vi.mock('bcryptjs', () => ({
  default: {
    compare: vi.fn(),
    hash: vi.fn().mockResolvedValue('hashed-pw'),
  },
}));

import prisma from '../config/prisma';
import bcrypt from 'bcryptjs';
import { signAccessToken, signRefreshToken, verifyRefreshToken } from '../middleware/auth';
import { recordAuditLog, isNewSignInDevice } from '../services/auditService';
import {
  login,
  refreshTokens,
  logout,
  createUser,
  changePassword,
} from '../services/authService';

const userMock = (prisma as any).user;
const tokenMock = (prisma as any).refreshToken;
const acctMock = (prisma as any).bankAccount;
const bcryptCompare = bcrypt.compare as ReturnType<typeof vi.fn>;
const bcryptHash = bcrypt.hash as ReturnType<typeof vi.fn>;
const signAccess = signAccessToken as ReturnType<typeof vi.fn>;
const signRefresh = signRefreshToken as ReturnType<typeof vi.fn>;
const verifyRefresh = verifyRefreshToken as ReturnType<typeof vi.fn>;
const audit = recordAuditLog as ReturnType<typeof vi.fn>;
const newDevice = isNewSignInDevice as ReturnType<typeof vi.fn>;

const MOCK_USER = {
  id: 'u1',
  email: 'test@x.com',
  name: 'Test User',
  role: 'MEMBER',
  isActive: true,
  deletedAt: null,
  passwordHash: '$2b$12$stored-hash',
};

const MOCK_STORED_TOKEN = {
  token: 'old-refresh-token',
  userId: 'u1',
  expiresAt: new Date(Date.now() + 7 * 24 * 3600 * 1000), // 7 days from now
};

beforeEach(() => {
  vi.clearAllMocks();
  userMock.findUnique.mockResolvedValue(MOCK_USER);
  userMock.create.mockResolvedValue(MOCK_USER);
  userMock.update.mockResolvedValue(MOCK_USER);
  tokenMock.findUnique.mockResolvedValue(MOCK_STORED_TOKEN);
  tokenMock.create.mockResolvedValue({});
  tokenMock.deleteMany.mockResolvedValue({ count: 1 });
  acctMock.findFirst.mockResolvedValue(null);
  acctMock.create.mockResolvedValue({ id: 'cash-1', userId: 'u1', isCashAccount: true });
  (prisma as any).$transaction.mockImplementation(async (fn: any) => fn(prisma));
  bcryptCompare.mockResolvedValue(true);
  bcryptHash.mockResolvedValue('hashed-pw');
  signAccess.mockReturnValue('mock-access-token');
  signRefresh.mockReturnValue('mock-refresh-token');
  verifyRefresh.mockReturnValue({ userId: 'u1', email: 'test@x.com', role: 'MEMBER' });
  audit.mockResolvedValue(null);
  newDevice.mockResolvedValue(false);
});

// ─────────────────────────────────────────────────────────────────────────────
// login
// ─────────────────────────────────────────────────────────────────────────────

describe('login', () => {
  it('security invariant: bcrypt.compare called even when user does not exist (constant-time)', async () => {
    userMock.findUnique.mockResolvedValue(null);
    bcryptCompare.mockResolvedValue(false);
    await expect(login('ghost@x.com', 'any-pass')).rejects.toThrow(/invalid/i);
    // CRITICAL: bcrypt.compare must be called with the dummy hash to prevent timing attacks
    expect(bcryptCompare).toHaveBeenCalled();
  });

  it('compares an unknown address against a well-formed cost-12 hash, so it costs as much as a real one', async () => {
    // A malformed hash makes bcrypt bail out at once: about a millisecond against about
    // 400 for a real account, which tells an attacker which addresses exist.
    userMock.findUnique.mockResolvedValue(null);
    bcryptCompare.mockResolvedValue(false);
    await expect(login('ghost@x.com', 'any-pass')).rejects.toThrow(/invalid/i);
    const [, hash] = bcryptCompare.mock.calls[0] as [string, string];
    expect(hash).toMatch(/^\$2[aby]\$12\$[./A-Za-z0-9]{53}$/);
  });

  it('throws Unauthorized when password does not match', async () => {
    bcryptCompare.mockResolvedValue(false);
    await expect(login('test@x.com', 'wrong-pass')).rejects.toThrow(/invalid/i);
  });

  it('throws Forbidden when user account is inactive', async () => {
    userMock.findUnique.mockResolvedValue({ ...MOCK_USER, isActive: false });
    bcryptCompare.mockResolvedValue(true);
    await expect(login('test@x.com', 'correct-pass')).rejects.toThrow(/deactivated/i);
  });

  it('happy path: returns tokens and user, updates lastLoginAt', async () => {
    const result = await login('test@x.com', 'correct-pass');
    expect(result.tokens.accessToken).toBe('mock-access-token');
    expect(result.tokens.refreshToken).toBe('mock-refresh-token');
    expect(result.user).toBeDefined();
    expect(userMock.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ lastLoginAt: expect.any(Date) }),
      }),
    );
  });

  it('stores new refresh token in database on successful login', async () => {
    await login('test@x.com', 'correct-pass');
    expect(tokenMock.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ userId: 'u1', token: 'mock-refresh-token' }),
      }),
    );
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// refreshTokens — 6 distinct paths
// ─────────────────────────────────────────────────────────────────────────────

describe('refreshTokens', () => {
  it('PATH 1: verifyRefreshToken throws → error propagates', async () => {
    verifyRefresh.mockImplementation(() => { throw new Error('invalid signature'); });
    await expect(refreshTokens('bad-token')).rejects.toThrow(/invalid signature/i);
  });

  it('PATH 2: token not in DB → nuke all user tokens + Unauthorized', async () => {
    tokenMock.findUnique.mockResolvedValue(null);
    await expect(refreshTokens('old-refresh-token')).rejects.toThrow(/invalid or expired/i);
    // Must nuke all tokens for this user as replay protection
    expect(tokenMock.deleteMany).toHaveBeenCalledWith({ where: { userId: 'u1' } });
  });

  it('PATH 3: token found but expiresAt in the past → Unauthorized', async () => {
    tokenMock.findUnique.mockResolvedValue({
      ...MOCK_STORED_TOKEN,
      expiresAt: new Date(Date.now() - 1000), // expired 1s ago
    });
    await expect(refreshTokens('old-refresh-token')).rejects.toThrow(/invalid or expired/i);
  });

  it('PATH 4: concurrent replay — deleteMany returns count=0 → nuke + Unauthorized', async () => {
    // Token exists in DB, not expired, but deleteMany says count=0 (someone else consumed it first)
    tokenMock.deleteMany.mockResolvedValue({ count: 0 });
    await expect(refreshTokens('old-refresh-token')).rejects.toThrow(/invalid or expired/i);
    // Nuke all user tokens
    expect(tokenMock.deleteMany).toHaveBeenCalledWith({ where: { userId: 'u1' } });
  });

  it('PATH 5: user inactive or deleted → Unauthorized', async () => {
    userMock.findUnique.mockResolvedValue({ ...MOCK_USER, isActive: false, deletedAt: null });
    tokenMock.deleteMany.mockResolvedValue({ count: 1 });
    await expect(refreshTokens('old-refresh-token')).rejects.toThrow(/inactive or deleted/i);
  });

  it('PATH 6: happy path → returns new token pair', async () => {
    tokenMock.deleteMany.mockResolvedValue({ count: 1 });
    const result = await refreshTokens('old-refresh-token');
    expect(result.accessToken).toBe('mock-access-token');
    expect(result.refreshToken).toBe('mock-refresh-token');
    expect(tokenMock.create).toHaveBeenCalled();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// logout
// ─────────────────────────────────────────────────────────────────────────────

describe('logout', () => {
  it('deletes the refresh token by value', async () => {
    await logout('some-refresh-token');
    expect(tokenMock.deleteMany).toHaveBeenCalledWith({ where: { token: 'some-refresh-token' } });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// createUser (auth service version — public signup / admin creation)
// ─────────────────────────────────────────────────────────────────────────────

describe('createUser (authService)', () => {
  it('throws Conflict when email already exists', async () => {
    userMock.findUnique.mockResolvedValue(MOCK_USER); // email taken
    await expect(
      createUser({ name: 'Bob', email: 'test@x.com', password: 'pass123' }),
    ).rejects.toThrow(/already exists/i);
  });

  it('hashes password and sets mustChangePassword=true', async () => {
    userMock.findUnique.mockResolvedValue(null); // email available
    await createUser({ name: 'Bob', email: 'new@x.com', password: 'plain-pass' });
    expect(bcryptHash).toHaveBeenCalledWith('plain-pass', 12);
    expect(userMock.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ mustChangePassword: true }),
      }),
    );
  });

  it('provisions a cash account for the new user, atomically with user creation', async () => {
    userMock.findUnique.mockResolvedValue(null);
    userMock.create.mockResolvedValue({ ...MOCK_USER, id: 'u-new' });

    await createUser({ name: 'Bob', email: 'new@x.com', password: 'plain-pass' });

    expect((prisma as any).$transaction).toHaveBeenCalled();
    expect(acctMock.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ userId: 'u-new', isCashAccount: true }) }),
    );
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// changePassword
// ─────────────────────────────────────────────────────────────────────────────

describe('changePassword', () => {
  it('throws NotFound when user does not exist', async () => {
    userMock.findUnique.mockResolvedValue(null);
    await expect(changePassword('u-x', 'new-pass')).rejects.toThrow(/not found/i);
  });

  it('throws BadRequest when old password is provided but wrong', async () => {
    bcryptCompare.mockResolvedValue(false);
    await expect(changePassword('u1', 'new-pass', 'wrong-old')).rejects.toThrow(/incorrect/i);
  });

  it('rejects a new password identical to the current one, and changes nothing', async () => {
    bcryptCompare.mockResolvedValue(true);
    await expect(changePassword('u1', 'Same-pass1', 'Same-pass1')).rejects.toThrow(/different from your current/i);
    expect(userMock.update).not.toHaveBeenCalled();
    expect(tokenMock.deleteMany).not.toHaveBeenCalled();
  });

  it('updates password hash and clears mustChangePassword flag', async () => {
    await changePassword('u1', 'new-plain-pass');
    expect(bcryptHash).toHaveBeenCalledWith('new-plain-pass', 12);
    expect(userMock.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ passwordHash: 'hashed-pw', mustChangePassword: false }),
      }),
    );
  });

  it('invalidates all refresh tokens after password change', async () => {
    await changePassword('u1', 'new-pass');
    expect(tokenMock.deleteMany).toHaveBeenCalledWith({ where: { userId: 'u1' } });
  });

  it('skips old-password check when oldPassword not provided (admin reset path)', async () => {
    await changePassword('u1', 'admin-reset-pass');
    expect(bcryptCompare).not.toHaveBeenCalled();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Sign-in activity (the Activity log's Security entries)
// ─────────────────────────────────────────────────────────────────────────────

const securityRow = (action: string, entityId: string, performedByUserId: string | null, newValue?: unknown) =>
  ({ action, entityType: 'User', entityId, performedByUserId, ...(newValue === undefined ? {} : { newValue }) });

describe('sign-in activity', () => {
  it('records a sign-in, saying whether the device is new', async () => {
    newDevice.mockResolvedValue(true);
    await login('test@x.com', 'correct-pass');
    expect(newDevice).toHaveBeenCalledWith('u1');
    expect(audit).toHaveBeenCalledWith(securityRow('SIGN_IN', 'u1', 'u1', { newDevice: true }));
  });

  it('records nothing for the public demo account signing in or out: anyone can', async () => {
    userMock.findUnique.mockResolvedValue({ ...MOCK_USER, email: 'demo@user.local' });
    await expect(login('demo@user.local', 'correct-pass')).resolves.toMatchObject({ tokens: expect.any(Object) });
    verifyRefresh.mockReturnValue({ userId: 'u1', email: 'demo@user.local', role: 'MEMBER' });
    await logout('demo-refresh-token');
    expect(newDevice).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it('records a wrong password against the account, by nobody', async () => {
    bcryptCompare.mockResolvedValue(false);
    await expect(login('test@x.com', 'wrong')).rejects.toThrow(/invalid/i);
    expect(audit).toHaveBeenCalledWith(securityRow('SIGN_IN_FAILED', 'u1', null, { reason: 'WRONG_PASSWORD' }));
  });

  it('records an unknown account without storing what was typed', async () => {
    userMock.findUnique.mockResolvedValue(null);
    bcryptCompare.mockResolvedValue(false);
    await expect(login('ghost@x.com', 'typed-secret')).rejects.toThrow(/invalid/i);
    expect(audit).toHaveBeenCalledTimes(1);
    expect(audit).toHaveBeenCalledWith(securityRow('SIGN_IN_FAILED', 'unknown', null, { reason: 'UNKNOWN_ACCOUNT' }));
    expect(JSON.stringify(audit.mock.calls)).not.toMatch(/ghost|typed-secret/);
  });

  it('records a deactivated account trying to sign in', async () => {
    userMock.findUnique.mockResolvedValue({ ...MOCK_USER, isActive: false });
    await expect(login('test@x.com', 'correct-pass')).rejects.toThrow(/deactivated/i);
    expect(audit).toHaveBeenCalledWith(securityRow('SIGN_IN_FAILED', 'u1', null, { reason: 'DEACTIVATED' }));
  });

  it('still signs in when the activity entry cannot be written', async () => {
    audit.mockRejectedValue(new Error('db down'));
    newDevice.mockRejectedValue(new Error('db down'));
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(login('test@x.com', 'correct-pass')).resolves.toMatchObject({ user: MOCK_USER });
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });

  it('still answers "invalid" (not a 500) when a failed sign-in cannot be recorded', async () => {
    audit.mockRejectedValue(new Error('db down'));
    bcryptCompare.mockResolvedValue(false);
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(login('test@x.com', 'wrong')).rejects.toThrow(/invalid/i);
    err.mockRestore();
  });

  it('records a sign-out when the refresh token decodes', async () => {
    await logout('some-refresh-token');
    expect(audit).toHaveBeenCalledWith(securityRow('SIGN_OUT', 'u1', 'u1'));
  });

  it('records nothing when the token was already revoked (a second sign-out, or a stale tab)', async () => {
    tokenMock.deleteMany.mockResolvedValue({ count: 0 });
    await logout('already-revoked-token');
    expect(audit).not.toHaveBeenCalled();
  });

  it('signs out quietly, recording nothing, when the refresh token does not decode', async () => {
    verifyRefresh.mockImplementation(() => { throw new Error('jwt expired'); });
    await logout('stale-token');
    expect(tokenMock.deleteMany).toHaveBeenCalledWith({ where: { token: 'stale-token' } });
    expect(audit).not.toHaveBeenCalled();
  });

  it('records a password change', async () => {
    await changePassword('u1', 'new-pass-123', 'old-pass');
    expect(audit).toHaveBeenCalledWith(securityRow('PASSWORD_CHANGED', 'u1', 'u1'));
  });

  // A token missing from the store is usually innocent: a password change revoked it, or
  // a second tab refreshed first. Without a record of rotated tokens there is no telling
  // a real replay apart, so the log stays quiet rather than raise false alarms.
  it('records nothing for a refresh token missing from the store', async () => {
    tokenMock.findUnique.mockResolvedValue(null);
    await expect(refreshTokens('old-refresh-token')).rejects.toThrow(/invalid or expired/i);
    expect(tokenMock.deleteMany).toHaveBeenCalledWith({ where: { userId: 'u1' } });
    expect(audit).not.toHaveBeenCalled();
  });

  it('records nothing when a refresh loses the race to a concurrent one', async () => {
    tokenMock.deleteMany.mockResolvedValue({ count: 0 });
    await expect(refreshTokens('old-refresh-token')).rejects.toThrow(/invalid or expired/i);
    expect(audit).not.toHaveBeenCalled();
  });

  it('does not call an expired (not replayed) refresh token a replay', async () => {
    tokenMock.findUnique.mockResolvedValue({ ...MOCK_STORED_TOKEN, expiresAt: new Date(Date.now() - 1000) });
    await expect(refreshTokens('old-refresh-token')).rejects.toThrow();
    expect(audit).not.toHaveBeenCalled();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// A pending forced password change travels in the token, so the server can enforce it
// ─────────────────────────────────────────────────────────────────────────────

describe('mustChangePassword claim', () => {
  it('login puts mustChangePassword in the token when the account must change its password', async () => {
    userMock.findUnique.mockResolvedValue({ ...MOCK_USER, mustChangePassword: true });
    bcryptCompare.mockResolvedValue(true);
    await login('test@x.com', 'correct-pass');
    expect(signAccess).toHaveBeenCalledWith({ userId: 'u1', email: 'test@x.com', role: 'MEMBER', mustChangePassword: true });
  });

  it('login leaves the claim out otherwise', async () => {
    userMock.findUnique.mockResolvedValue({ ...MOCK_USER, mustChangePassword: false });
    bcryptCompare.mockResolvedValue(true);
    await login('test@x.com', 'correct-pass');
    expect(signAccess).toHaveBeenCalledWith({ userId: 'u1', email: 'test@x.com', role: 'MEMBER' });
  });

  it('refresh reads the flag from the account, not from the old token', async () => {
    // An admin reset sets the flag after the old token was issued without it.
    userMock.findUnique.mockResolvedValue({ ...MOCK_USER, mustChangePassword: true });
    tokenMock.deleteMany.mockResolvedValue({ count: 1 });
    await refreshTokens('old-refresh-token');
    expect(signAccess).toHaveBeenCalledWith({ userId: 'u1', email: 'test@x.com', role: 'MEMBER', mustChangePassword: true });
  });

  it('refresh leaves the claim out once the password has been changed', async () => {
    userMock.findUnique.mockResolvedValue({ ...MOCK_USER, mustChangePassword: false });
    tokenMock.deleteMany.mockResolvedValue({ count: 1 });
    await refreshTokens('old-refresh-token');
    expect(signAccess).toHaveBeenCalledWith({ userId: 'u1', email: 'test@x.com', role: 'MEMBER' });
  });
});
