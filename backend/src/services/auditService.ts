import { Prisma } from '@prisma/client';
import { prisma } from '../config/prisma';
import { isTest } from '../config/env';
import { getRequestContext } from '../utils/requestContext';
import { currentTenant } from '../config/tenant';
import { kindOf, subjectUserOf, deviceLabel, ipPrefix, type AuthAction } from './activityRules';

export type AuditAction = 'CREATE' | 'UPDATE' | 'DELETE' | 'RECONCILE' | 'SET_OPENING_BALANCE' | 'RESET_PASSWORD' | 'GENERATE' | 'EXPORT' | AuthAction;

function toJsonValue(value: unknown): Prisma.InputJsonValue | undefined {
  if (value === undefined) return undefined;
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

/**
 * Write one audit row. Besides the snapshots, it files the row for the Activity log: its
 * kind, whose data it concerns, and the device of the request that caused it (read from
 * the request context, so no call site passes it). The address is kept, as a network
 * prefix, on sign-in rows only.
 */
export async function recordAuditLog(input: {
  /** Null for the scheduler, and for a failed sign-in to an account that does not exist. */
  performedByUserId: string | null;
  action: AuditAction | string;
  entityType: string;
  entityId: string;
  oldValue?: unknown;
  newValue?: unknown;
}) {
  if (isTest) return null;
  if (!prisma.auditLog?.create) return null;
  const kind = kindOf(input);
  // The demo's activity log is readable by anyone who signs in as its admin, and its
  // requests come from strangers: keep their browsers and addresses out of it.
  const context = currentTenant() === 'demo' ? undefined : getRequestContext();
  return prisma.auditLog.create({
    data: {
      performedByUserId: input.performedByUserId,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId,
      kind,
      subjectUserId: subjectUserOf(input),
      deviceLabel: deviceLabel(context?.userAgent),
      ipPrefix: kind === 'SECURITY' ? ipPrefix(context?.ip) : null,
      oldValueJson: toJsonValue(input.oldValue),
      newValueJson: toJsonValue(input.newValue),
    },
  });
}

/**
 * Whether this sign-in comes from a device the user has not signed in from before:
 * they have signed in earlier, but never with this device label. A first-ever sign-in
 * is not "new device" (everything would be), nor is one with no recognisable browser.
 */
export async function isNewSignInDevice(userId: string): Promise<boolean> {
  const label = deviceLabel(getRequestContext()?.userAgent);
  if (!label || !prisma.auditLog?.findFirst) return false;
  const signIns = { action: 'SIGN_IN', entityType: 'User', entityId: userId };
  const [earlier, sameDevice] = await Promise.all([
    prisma.auditLog.findFirst({ where: signIns, select: { id: true } }),
    prisma.auditLog.findFirst({ where: { ...signIns, deviceLabel: label }, select: { id: true } }),
  ]);
  return earlier !== null && sameDevice === null;
}
