/**
 * The pending-password-change gate, tested through the real app.
 *
 * requireAuth allows a token carrying `mustChangePassword` onto exactly two routes, and it
 * names them by their full path (`GET /api/auth/me`, `POST /api/auth/change-password`).
 * The middleware tests call it with hand-built paths; this file goes through createApp, so
 * moving a router to another mount point fails here instead of locking every pending
 * account out of the change-password screen.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

vi.mock('../config/prisma', () => {
  const prisma = {
    $queryRaw: vi.fn().mockResolvedValue([{ '?column?': 1 }]),
    user: { findUnique: vi.fn(), findFirst: vi.fn() },
  };
  return { default: prisma, prisma };
});

vi.mock('../services/authService', () => ({
  changePassword: vi.fn(),
}));

import { createApp } from '../app';
import { signAccessToken } from '../middleware/auth';
import { prisma } from '../config/prisma';
import { changePassword } from '../services/authService';

const app = createApp();
const base = { userId: 'u1', email: 'a@b.c', role: 'ADMIN' as const };
const pending = `Bearer ${signAccessToken({ ...base, mustChangePassword: true })}`;
const cleared = `Bearer ${signAccessToken(base)}`;

beforeEach(() => {
  vi.clearAllMocks();
  (prisma as any).user.findUnique.mockResolvedValue({ id: 'u1', email: 'a@b.c', mustChangePassword: true });
});

describe('a token that must change its password, through the real app', () => {
  it('can read who it is', async () => {
    const res = await request(app).get('/api/auth/me').set('Authorization', pending);
    expect(res.status).toBe(200);
    expect(res.body.data.mustChangePassword).toBe(true);
  });

  it('can change the password', async () => {
    const res = await request(app)
      .post('/api/auth/change-password')
      .set('Authorization', pending)
      .send({ oldPassword: 'whatever', newPassword: 'Another1pass' });
    expect(res.status).toBe(200);
    expect(changePassword).toHaveBeenCalledWith('u1', 'Another1pass', 'whatever');
  });

  it.each([
    ['GET', '/api/accounts'],
    ['GET', '/api/transactions'],
    ['GET', '/api/admin/users'],
    ['GET', '/api/auth/me/'],
  ])('is refused on %s %s', async (method, path) => {
    const res = await (request(app) as any)[method.toLowerCase()](path).set('Authorization', pending);
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('PASSWORD_CHANGE_REQUIRED');
  });

  it('a token without the claim is not gated', async () => {
    const res = await request(app).get('/api/auth/me').set('Authorization', cleared);
    expect(res.status).toBe(200);
  });
});
