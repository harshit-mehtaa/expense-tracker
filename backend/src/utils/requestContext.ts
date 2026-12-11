import { AsyncLocalStorage } from 'node:async_hooks';
import type { RequestHandler } from 'express';

/**
 * What the Activity log records about the request that caused a change: the browser
 * (turned into a "Chrome · Windows" label) and the address (kept only on sign-in rows,
 * as a /24 prefix). Carried in AsyncLocalStorage so recordAuditLog can read it without
 * `req` being threaded through every route.
 */
export interface RequestContext {
  userAgent?: string;
  ip?: string;
}

const store = new AsyncLocalStorage<RequestContext>();

/** Mount after the body parsers and before the routes. */
export const requestContext: RequestHandler = (req, _res, next) => {
  store.run({ userAgent: req.get('user-agent') ?? undefined, ip: req.ip }, next);
};

/** The current request's context; undefined outside a request (the scheduler, a script). */
export function getRequestContext(): RequestContext | undefined {
  return store.getStore();
}
