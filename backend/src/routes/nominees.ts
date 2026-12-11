import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth';
import { asyncHandler } from '../utils/asyncHandler';
import { sendNoContent, sendSuccess } from '../utils/response';
import { resolveTargetUserId } from '../utils/resolveTargetUserId';
import { recordAuditLog } from '../services/auditService';
import * as svc from '../services/nomineeService';
import { getISTDateBoundary } from '../utils/financialYear';

/**
 * Nominees, for every signed-in user. Who may see and change which holding is decided in
 * the service: a member their own, an admin anyone's.
 */
const router = Router();
router.use(requireAuth);

const requesterOf = (req: Express.Request) => ({ userId: req.user!.userId, role: req.user!.role });

/** A calendar date ("2016-04-01"), or null to clear it. */
const dateOrNull = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2016-04-01')
  // A regex-shaped 2016-02-30 would otherwise roll over to 1 Mar (as in accounts.ts).
  .refine((s) => {
    const parsed = new Date(`${s}T00:00:00.000Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === s;
  }, 'Not a real date')
  .refine((s) => s >= '1900-01-01', 'Use a date after 1900')
  .refine((s) => getISTDateBoundary(s, 'start') <= new Date(), 'The date cannot be in the future')
  .transform((s) => new Date(`${s}T00:00:00.000Z`))
  .nullable()
  .optional()
  .transform((d) => d ?? null);

/** Shares are sent as strings so they reach the Decimal total untouched by floats. */
const share = z
  .string()
  .regex(/^\d{1,3}(\.\d{1,2})?$/, 'A share has at most two decimals')
  .refine((s) => Number(s) > 0 && Number(s) <= 100, 'A share is more than 0 and at most 100');

const nominationBody = z.object({
  status: z.enum(['SET', 'NEEDS_UPDATE', 'NOT_APPLICABLE']),
  nominees: z
    .array(z.object({
      name: z.string().trim().min(1).max(100),
      relation: z.string().trim().max(50).nullable().optional().transform((r) => r || null),
      sharePercent: share,
    }))
    .max(svc.MAX_NOMINEES),
  needsUpdateReason: z.string().trim().max(300).nullable().optional().transform((r) => r || null),
  nominatedOn: dateOrNull,
});

const willBody = z.object({
  madeOn: dateOrNull,
  location: z.string().trim().max(200).nullable().optional().transform((l) => l || null),
});

router.get('/', asyncHandler(async (req, res) => {
  const viewUserId = await resolveTargetUserId(req, { paramName: 'userId' });
  sendSuccess(res, await svc.listNominees(requesterOf(req), viewUserId));
}));

// Before /:kind/:targetId, which would otherwise read "will" as a holding kind.
router.put('/will/:userId', asyncHandler(async (req, res) => {
  const body = willBody.parse(req.body);
  const { before, after } = await svc.saveWill(requesterOf(req), req.params.userId, body);
  await recordAuditLog({
    performedByUserId: req.user!.userId,
    action: 'UPDATE',
    entityType: 'Will',
    entityId: req.params.userId,
    oldValue: before,
    newValue: after,
  });
  sendSuccess(res, after);
}));

router.put('/:kind/:targetId', asyncHandler(async (req, res) => {
  const target = svc.parseTarget(req.params.kind, req.params.targetId);
  const body = nominationBody.parse(req.body);
  const { id, before, after } = await svc.saveNomination(requesterOf(req), target, body);
  await recordAuditLog({
    performedByUserId: req.user!.userId,
    action: before ? 'UPDATE' : 'CREATE',
    entityType: 'Nomination',
    entityId: id,
    oldValue: before,
    newValue: after,
  });
  sendSuccess(res, after);
}));

router.delete('/:kind/:targetId', asyncHandler(async (req, res) => {
  const target = svc.parseTarget(req.params.kind, req.params.targetId);
  const cleared = await svc.clearNomination(requesterOf(req), target);
  if (cleared) {
    await recordAuditLog({
      performedByUserId: req.user!.userId,
      action: 'DELETE',
      entityType: 'Nomination',
      entityId: cleared.id,
      oldValue: cleared.before,
      newValue: null,
    });
  }
  sendNoContent(res);
}));

export default router;
