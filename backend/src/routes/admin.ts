import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireAdmin } from '../middleware/auth';
import { asyncHandler } from '../utils/asyncHandler';
import { sendSuccess, sendCreated, sendNoContent } from '../utils/response';
import * as svc from '../services/adminService';
import { optionalQueryInt } from '../utils/querySchemas';
import { recordAuditLog } from '../services/auditService';
import { createDatabaseBackup, backupFilename } from '../services/backupService';

const router = Router();
router.use(requireAuth, requireAdmin);

router.get('/users', asyncHandler(async (_req, res) => {
  const users = await svc.getAllUsers();
  sendSuccess(res, users);
}));

router.post('/users', asyncHandler(async (req, res) => {
  const data = z.object({
    name: z.string().min(1),
    email: z.string().email(),
    password: z.string().min(8),
    role: z.enum(['ADMIN', 'MEMBER']).default('MEMBER'),
    panNumberMasked: z.string().optional(),
    colorTag: z.string().optional(),
  }).parse(req.body);
  const user = await svc.createUser(data);
  await recordAuditLog({
    performedByUserId: req.user!.userId,
    action: 'CREATE',
    entityType: 'User',
    entityId: user.id,
    newValue: user,
  });
  sendCreated(res, user);
}));

router.put('/users/:id', asyncHandler(async (req, res) => {
  const data = z.object({
    name: z.string().optional(),
    email: z.string().email().optional(),
    role: z.enum(['ADMIN', 'MEMBER']).optional(),
    isActive: z.boolean().optional(),
    colorTag: z.string().optional(),
    panNumberMasked: z.string().optional(),
  }).parse(req.body);
  const oldUser = await svc.getUserForAudit(req.params.id);
  const user = await svc.updateUser(req.params.id, req.user!.userId, data);
  await recordAuditLog({
    performedByUserId: req.user!.userId,
    action: 'UPDATE',
    entityType: 'User',
    entityId: user.id,
    oldValue: oldUser,
    newValue: user,
  });
  sendSuccess(res, user);
}));

router.delete('/users/:id', asyncHandler(async (req, res) => {
  const oldUser = await svc.getUserForAudit(req.params.id);
  const deleted = await svc.deleteUser(req.params.id, req.user!.userId);
  await recordAuditLog({
    performedByUserId: req.user!.userId,
    action: 'DELETE',
    entityType: 'User',
    entityId: deleted?.id ?? req.params.id,
    oldValue: oldUser,
  });
  sendNoContent(res);
}));

router.post('/users/:id/reset-password', asyncHandler(async (req, res) => {
  const { password } = z.object({ password: z.string().min(8) }).parse(req.body);
  const user = await svc.resetUserPassword(req.params.id, password);
  await recordAuditLog({
    performedByUserId: req.user!.userId,
    action: 'RESET_PASSWORD',
    entityType: 'User',
    entityId: user?.id ?? req.params.id,
    newValue: { mustChangePassword: user?.mustChangePassword ?? true },
  });
  sendSuccess(res, { message: 'Password reset. User will be prompted to change on next login.' });
}));

const auditLogQuery = z.object({
  page: optionalQueryInt(1, 100_000).transform((p) => p ?? 1),
  // Capped rather than rejected, matching pagination.ts's MAX_LIMIT contract.
  limit: optionalQueryInt(1).transform((l) => Math.min(l ?? 50, 100)),
});

router.get('/audit-log', asyncHandler(async (req, res) => {
  const { page, limit } = auditLogQuery.parse(req.query);
  const data = await svc.getAuditLog(page, limit);
  sendSuccess(res, data);
}));

// Whole-database SQL dump. Admin-only via router.use above: it holds every member's data
// and every password hash. Audited so a download is never invisible.
router.get('/backup', asyncHandler(async (req, res) => {
  // `res` 'close' before the response finished = the client (or nginx) gave up: stop the
  // dump rather than let it run to completion for no one.
  const abort = new AbortController();
  res.on('close', () => { if (!res.writableFinished) abort.abort(); });
  const dump = await createDatabaseBackup(undefined, { signal: abort.signal });
  const filename = backupFilename();
  await recordAuditLog({
    performedByUserId: req.user!.userId,
    action: 'EXPORT',
    entityType: 'DatabaseBackup',
    entityId: filename,
    newValue: { bytes: dump.length },
  });
  res.setHeader('Content-Type', 'application/sql; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Cache-Control', 'no-store');
  res.send(dump);
}));

export default router;
