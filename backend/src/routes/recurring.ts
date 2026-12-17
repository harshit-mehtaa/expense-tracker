import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../utils/asyncHandler';
import { sendSuccess, sendCreated, sendNoContent } from '../utils/response';
import { requireAuth } from '../middleware/auth';
import * as recurringService from '../services/recurringService';
import { RecurringFrequency } from '@prisma/client';
import { resolveTargetUserId, resolveWriteUserId } from '../utils/resolveTargetUserId';
import { recordAuditLog } from '../services/auditService';
import { PAYMENT_MODE } from '../constants/paymentModes';
import { TAGS } from '../constants/tags';
import { ASSET_LINK_KINDS } from '../utils/transactionLinks';

const router = Router();
router.use(requireAuth);

const createRuleSchema = z.object({
  bankAccountId: z.string().cuid().optional(),
  categoryId: z.string().cuid().optional(),
  amount: z.number().positive('Amount must be positive'),
  type: z.enum(['INCOME', 'EXPENSE', 'TRANSFER']),
  paymentMode: PAYMENT_MODE.optional(),
  description: z.string().min(1).max(500),
  tags: TAGS.default([]),
  gstAmount: z.number().nonnegative().optional(),
  frequency: z.nativeEnum(RecurringFrequency),
  nextRunDate: z.string().optional(),
  assetLink: z.object({ kind: z.enum(ASSET_LINK_KINDS), id: z.string().cuid() }).optional(),
});

const updateRuleSchema = z.object({
  frequency: z.nativeEnum(RecurringFrequency).optional(),
  nextRunDate: z.string().optional(),
  isActive: z.boolean().optional(),
});

router.get(
  '/',
  asyncHandler(async (req: Request, res: Response) => {
    const { userId, role } = req.user!;
    const targetUserId = await resolveTargetUserId(req);
    // An admin with no member chosen ("Everyone") gets the whole family.
    const effectiveUserId = role === 'ADMIN' ? targetUserId : userId;
    const rules = await recurringService.listRecurringRules(effectiveUserId, role);
    sendSuccess(res, rules);
  }),
);

router.post(
  '/',
  asyncHandler(async (req: Request, res: Response) => {
    const body = createRuleSchema.parse(req.body);
    const ownerUserId = await resolveWriteUserId(req);
    const rule = await recurringService.createRecurringRule(ownerUserId, body);
    await recordAuditLog({
      performedByUserId: req.user!.userId,
      action: 'CREATE',
      entityType: 'RecurringRule',
      entityId: rule.id,
      newValue: rule,
    });
    sendCreated(res, rule, 'Recurring rule created');
  }),
);

router.put(
  '/:id',
  asyncHandler(async (req: Request, res: Response) => {
    const body = updateRuleSchema.parse(req.body);
    const rule = await recurringService.updateRecurringRule(req.params.id, req.user!.userId, body, req.user!.role);
    await recordAuditLog({
      performedByUserId: req.user!.userId,
      action: 'UPDATE',
      entityType: 'RecurringRule',
      entityId: rule.id,
      newValue: rule,
    });
    sendSuccess(res, rule, 'Recurring rule updated');
  }),
);

router.delete(
  '/:id',
  asyncHandler(async (req: Request, res: Response) => {
    await recurringService.deleteRecurringRule(req.params.id, req.user!.userId, req.user!.role);
    await recordAuditLog({
      performedByUserId: req.user!.userId,
      action: 'DELETE',
      entityType: 'RecurringRule',
      entityId: req.params.id,
    });
    sendNoContent(res);
  }),
);

// Manual trigger — generates any due transactions now (useful for testing / catch-up)
router.post(
  '/generate',
  asyncHandler(async (req: Request, res: Response) => {
    // An admin with no member chosen ("Everyone") sees the whole family's rules, so runs
    // them all, with one activity row per member as the hourly scheduler writes.
    if (req.user!.role === 'ADMIN' && !req.query.targetUserId && !req.query.userId) {
      const { generated, byUser } = await recurringService.generateDueRecurringTransactionsForAllUsers();
      for (const run of byUser) {
        await recordAuditLog({
          performedByUserId: req.user!.userId,
          action: 'GENERATE',
          entityType: 'RecurringRule',
          entityId: run.userId,
          newValue: run,
        });
      }
      sendSuccess(res, { generated }, `Generated ${generated} transaction(s)`);
      return;
    }
    const ownerUserId = await resolveWriteUserId(req);
    const result = await recurringService.generateDueRecurringTransactions(ownerUserId);
    if (result.generated > 0) {
      await recordAuditLog({
        performedByUserId: req.user!.userId,
        action: 'GENERATE',
        entityType: 'RecurringRule',
        entityId: req.user!.userId,
        // Whose rules ran: an admin can run them for a family member.
        newValue: { ...result, userId: ownerUserId },
      });
    }
    sendSuccess(res, result, `Generated ${result.generated} transaction(s)`);
  }),
);

export default router;
