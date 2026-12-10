import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth';
import { asyncHandler } from '../utils/asyncHandler';
import { sendCreated, sendNoContent, sendSuccess } from '../utils/response';
import * as rules from '../services/categoryRuleService';
import { recordAuditLog } from '../services/auditService';
import { listLearnedCategories } from '../services/merchantMemoryService';
import { resolveTargetUserId, resolveWriteUserId } from '../utils/resolveTargetUserId';

const router = Router();
router.use(requireAuth);

const ruleSchema = z.object({
  matchType: z.enum(['KEYWORD', 'REGEX']).default('KEYWORD'),
  // The length cap is part of the ReDoS bound — see utils/safeRegex.ts.
  pattern: z.string().trim().min(1).max(200),
  categoryId: z.string().cuid(),
});

router.get('/', asyncHandler(async (req, res) => {
  const targetUserId = await resolveTargetUserId(req);
  const effectiveUserId = req.user!.role === 'ADMIN' ? (targetUserId ?? req.user!.userId) : req.user!.userId;
  const data = await rules.listCategoryRules(effectiveUserId);
  sendSuccess(res, data);
}));

// What merchant memory has learned from this user's history (read-only: it changes as
// their transactions are recategorized). Same target-user rule as the rule list above.
router.get('/learned', asyncHandler(async (req, res) => {
  const targetUserId = await resolveTargetUserId(req);
  const effectiveUserId = req.user!.role === 'ADMIN' ? (targetUserId ?? req.user!.userId) : req.user!.userId;
  sendSuccess(res, await listLearnedCategories(effectiveUserId));
}));

router.post('/', asyncHandler(async (req, res) => {
  const data = ruleSchema.parse(req.body);
  const ownerUserId = await resolveWriteUserId(req);
  const rule = await rules.createCategoryRule(ownerUserId, data);
  await recordAuditLog({
    performedByUserId: req.user!.userId,
    action: 'CREATE',
    entityType: 'CategoryRule',
    entityId: rule.id,
    newValue: rule,
  });
  sendCreated(res, rule);
}));

router.delete('/:id', asyncHandler(async (req, res) => {
  const deleted = await rules.deleteCategoryRule(req.user!.userId, req.params.id, req.user!.role);
  await recordAuditLog({
    performedByUserId: req.user!.userId,
    action: 'DELETE',
    entityType: 'CategoryRule',
    entityId: deleted.id,
    oldValue: deleted,
  });
  sendNoContent(res);
}));

export default router;
