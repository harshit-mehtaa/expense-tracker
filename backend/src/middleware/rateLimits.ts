import type { Request, RequestHandler } from 'express';
import rateLimit from 'express-rate-limit';
import jwt from 'jsonwebtoken';
import { env } from '../config/env';
import { isDemoEmail } from '../config/demo';
import { tenantForEmail } from '../config/tenant';
import type { AuthPayload } from './auth';

/**
 * Rate limits. Behind Docker's port forwarding every request reaches the app from the
 * same address (the Docker gateway), so an address says nothing about who is asking:
 * limits keyed by it are one bucket for the whole family, and for anyone else who can
 * reach the app. So each limit is keyed by WHO the request is from wherever that can be
 * proven (a token signed by us), and only falls back to the address otherwise.
 *
 *  - Everything signed in: per person, generous. A family member editing transactions
 *    makes hundreds of requests a quarter-hour; one member never uses up another's.
 *  - Session renewal and sign-out: per person, by the renewal cookie. Not in the general
 *    limit, so a burst of other requests can never refuse a renewal (signing someone
 *    out) or a sign-out (leaving the session alive after the page says it ended).
 *  - Sign-in: per email address (brute force), counting only failed attempts, under an
 *    overall ceiling (each attempt costs a deliberately slow password check, even for an
 *    address that doesn't exist). The demo's addresses, whose password is public, get a
 *    generous allowance of their own and stay out of the ceiling, so demo visitors can
 *    never use it up for the family. The trade-off, with every client on one address: an
 *    outsider who knows a member's email can block that address for 15 minutes, and
 *    1,000 attempts block every family sign-in for 15 minutes (those already signed in
 *    are unaffected: renewal has its own limit).
 *  - Anything else (no token, or one we didn't sign): one shared bucket.
 */

const WINDOW_MS = 15 * 60 * 1000;

export interface RateLimits {
  signedIn: number;
  anonymous: number;
  refresh: number;
  login: number;
  demoLogin: number;
  loginCeiling: number;
}

export const RATE_LIMITS: RateLimits = {
  signedIn: 3000,
  anonymous: 500,
  refresh: 200,
  login: 20,
  demoLogin: 200,
  loginCeiling: 1000,
};

/** Longer than any token we issue: anything longer is not ours, so not worth verifying. */
const MAX_TOKEN_LENGTH = 4096;
/** The longest-lived token we issue (the renewal cookie). Anything expired longer ago
 * names no one: a leaked old token must not drain its owner's allowance forever. */
const MAX_TOKEN_AGE_S = 7 * 24 * 60 * 60;

const TOO_MANY = { success: false, message: 'Too many requests. Please try again in a few minutes.' };
const TOO_MANY_SIGN_INS = { success: false, message: 'Too many attempts. Please try again later.' };

/**
 * Who a token was issued to, as a rate-limit key, if it carries our signature; null if it
 * doesn't. Recent expiry is ignored: an expired token was still issued to that person,
 * and the request it rides on is theirs (refused by requireAuth, but counted against
 * them). One expired longer ago than any token lives names no one. The
 * key names the database too, so a family member and a demo user can never share one.
 */
export function tokenKey(token: string | undefined, secret: string): string | null {
  if (!token || token.length > MAX_TOKEN_LENGTH) return null;
  try {
    const payload = jwt.verify(token, secret, { ignoreExpiration: true }) as Partial<AuthPayload> & { exp?: number };
    if (typeof payload.userId !== 'string' || typeof payload.email !== 'string') return null;
    if (typeof payload.exp === 'number' && payload.exp < Date.now() / 1000 - MAX_TOKEN_AGE_S) return null;
    return `user:${tenantForEmail(payload.email)}:${payload.userId}`;
  } catch {
    return null;
  }
}

/** The request's path, as the router would match it: case and ONE trailing slash ignored. */
const routedPath = (req: Request): string => req.path.toLowerCase().replace(/\/$/, '');

/**
 * Sign-in and renewal have limits of their own (below), on their routes. These are where
 * app.ts mounts the auth router: move it, and change them with it (a stale entry fails
 * safe, counting those requests twice, but nothing else would say why).
 */
const OWN_LIMITS = new Set(['/api/auth/login', '/api/auth/refresh', '/api/auth/logout']);

/** Key of the general limit, worked out once per request (keyGenerator and limit both ask). */
const apiKeys = new WeakMap<Request, string>();
function apiKey(req: Request): string {
  let key = apiKeys.get(req);
  if (key === undefined) {
    const header = req.headers.authorization;
    const bearer = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
    key = tokenKey(bearer, env.JWT_SECRET) ?? `ip:${req.ip}`;
    apiKeys.set(req, key);
  }
  return key;
}

/** The general limit, for every request: mount it before the body parsers. */
export function apiRateLimit(limits: RateLimits = RATE_LIMITS): RequestHandler {
  return rateLimit({
    windowMs: WINDOW_MS,
    keyGenerator: apiKey,
    limit: (req) => (apiKey(req).startsWith('user:') ? limits.signedIn : limits.anonymous),
    skip: (req) => req.method === 'POST' && OWN_LIMITS.has(routedPath(req)),
    message: TOO_MANY,
    standardHeaders: true,
    legacyHeaders: false,
  });
}

/** Session renewal and sign-out, per person by the renewal cookie: mount after cookieParser. */
export function refreshRateLimit(limits: RateLimits = RATE_LIMITS): RequestHandler {
  return rateLimit({
    windowMs: WINDOW_MS,
    // A request without a valid cookie is refused by the route anyway; such requests
    // share a bucket of their own, which no one's real renewal ever draws on.
    keyGenerator: (req) => tokenKey(req.cookies?.refreshToken, env.JWT_REFRESH_SECRET) ?? 'anonymous',
    limit: limits.refresh,
    message: TOO_MANY,
    standardHeaders: true,
    legacyHeaders: false,
  });
}

/** The address a sign-in is for, as the account lookup would read it. */
function loginEmail(req: Request): string {
  const email: unknown = req.body?.email;
  return typeof email === 'string' ? email.trim().toLowerCase().slice(0, 320) : '';
}

/** Sign-in: the overall ceiling, then per address. Mount after express.json. */
export function loginRateLimits(limits: RateLimits = RATE_LIMITS): RequestHandler[] {
  return [
    rateLimit({
      windowMs: WINDOW_MS,
      keyGenerator: () => 'all-sign-ins',
      limit: limits.loginCeiling,
      skip: (req) => isDemoEmail(loginEmail(req)),
      message: TOO_MANY_SIGN_INS,
      standardHeaders: true,
      legacyHeaders: false,
    }),
    rateLimit({
      windowMs: WINDOW_MS,
      keyGenerator: (req) => `email:${loginEmail(req)}`,
      limit: (req) => (isDemoEmail(loginEmail(req)) ? limits.demoLogin : limits.login),
      // A member signing in successfully is not guessing: only failures count.
      skipSuccessfulRequests: true,
      message: TOO_MANY_SIGN_INS,
      standardHeaders: true,
      legacyHeaders: false,
    }),
  ];
}
