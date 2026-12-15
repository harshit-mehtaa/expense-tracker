import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { randomUUID } from 'crypto';
import { env } from '../config/env';
import { AppError } from '../utils/AppError';
import { Role } from '@prisma/client';
import { demoMayRequest, isDemoEmail } from '../config/demo';
import { runAsTenant, tenantForEmail } from '../config/tenant';

export interface AuthPayload {
  userId: string;
  email: string;
  role: Role;
  /** Present only while the account must change its password: see requireAuth. */
  mustChangePassword?: true;
}

/** The claims for an account, read from the account itself rather than an older token. */
export function authPayloadFor(user: { id: string; email: string; role: Role; mustChangePassword: boolean }): AuthPayload {
  return {
    userId: user.id,
    email: user.email,
    role: user.role,
    ...(user.mustChangePassword ? { mustChangePassword: true as const } : {}),
  };
}

// The only calls an account with a pending forced password change may make: who am I,
// and change it. The UI redirects such an account too, but the API is what holds the line.
const ALLOWED_PENDING_PASSWORD_CHANGE = new Set(['GET /api/auth/me', 'POST /api/auth/change-password']);

/**
 * Verifies the JWT access token from the Authorization header.
 * Attaches the decoded payload to req.user.
 */
export function requireAuth(req: Request, _res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith('Bearer ')) {
    return next(AppError.unauthorized('Missing or invalid Authorization header'));
  }

  const token = authHeader.slice(7);
  let payload: AuthPayload;
  try {
    payload = jwt.verify(token, env.JWT_SECRET) as AuthPayload;
    if (payload.mustChangePassword) {
      const path = req.originalUrl.split('?')[0];
      if (!ALLOWED_PENDING_PASSWORD_CHANGE.has(`${req.method} ${path}`)) {
        return next(new AppError('Change your password to continue', 403, 'PASSWORD_CHANGE_REQUIRED'));
      }
    }
    // The demo account is read-only: see config/demo.ts.
    if (isDemoEmail(payload.email) && !demoMayRequest(req.method, req.originalUrl.split('?')[0])) {
      return next(new AppError('The demo account is read-only', 403, 'DEMO_READ_ONLY'));
    }
    req.user = payload;
  } catch (err) {
    if (err instanceof jwt.TokenExpiredError) {
      return next(AppError.unauthorized('Access token expired'));
    }
    return next(AppError.unauthorized('Invalid access token'));
  }
  // Everything after this runs against the database the account lives in: the demo
  // family's for a demo address, the family's own otherwise (config/tenant.ts).
  runAsTenant(tenantForEmail(payload.email), next);
}

/**
 * Middleware that requires Admin role.
 * Must be used AFTER requireAuth.
 */
export function requireAdmin(req: Request, _res: Response, next: NextFunction): void {
  if (!req.user) return next(AppError.unauthorized());
  if (req.user.role !== Role.ADMIN) {
    return next(AppError.forbidden('Admin access required'));
  }
  next();
}

/**
 * Generates a new access token (15 minutes).
 */
export function signAccessToken(payload: AuthPayload): string {
  return jwt.sign(payload, env.JWT_SECRET, { expiresIn: '15m' });
}

/**
 * Generates a new refresh token (7 days).
 */
export function signRefreshToken(payload: AuthPayload): string {
  return jwt.sign(payload, env.JWT_REFRESH_SECRET, { expiresIn: '7d', jwtid: randomUUID() });
}

/**
 * Verifies a refresh token and returns the payload.
 */
export function verifyRefreshToken(token: string): AuthPayload {
  try {
    return jwt.verify(token, env.JWT_REFRESH_SECRET) as AuthPayload;
  } catch {
    throw AppError.unauthorized('Invalid or expired refresh token');
  }
}

/**
 * The address a refresh token was issued to, if its signature is ours, whether or not it
 * has expired; null otherwise. Sign-out uses it to pick the database the token is stored
 * in, and an expired token is still worth deleting there.
 */
export function refreshTokenEmail(token: string): string | null {
  try {
    const payload = jwt.verify(token, env.JWT_REFRESH_SECRET, { ignoreExpiration: true }) as Partial<AuthPayload>;
    return typeof payload.email === 'string' ? payload.email : null;
  } catch {
    return null;
  }
}
