-- Activity log. Every AuditLog row is kept (the *ForAudit snapshots are how deleted records
-- are recovered); these columns only describe rows for the Activity page.

-- The scheduler and a failed sign-in to an unknown account have no performer.
ALTER TABLE "AuditLog" ALTER COLUMN "performedByUserId" DROP NOT NULL;

ALTER TABLE "AuditLog" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'CHANGE';
ALTER TABLE "AuditLog" ADD COLUMN "subjectUserId" TEXT;
ALTER TABLE "AuditLog" ADD COLUMN "deviceLabel" TEXT;
ALTER TABLE "AuditLog" ADD COLUMN "ipPrefix" TEXT;

-- Backfill kind with the same ordered rules as kindOf() in src/services/activityRules.ts.
UPDATE "AuditLog" SET "kind" = CASE
  WHEN "action" IN ('SIGN_IN', 'SIGN_IN_FAILED', 'SIGN_OUT', 'PASSWORD_CHANGED', 'SESSION_REPLAY') THEN 'SECURITY'
  WHEN "entityType" = 'DatabaseBackup' THEN 'BACKUP'
  WHEN "action" = 'EXPORT' THEN 'EXPORT'
  WHEN "entityType" = 'BankStatementImport' THEN 'IMPORT'
  WHEN "entityType" = 'User' THEN 'ACCESS'
  WHEN "performedByUserId" IS NULL THEN 'AUTOMATIC'
  ELSE 'CHANGE'
END;

-- Backfill subject with the rules of subjectUserOf(): the user a User row is about, else
-- the string userId in the new snapshot, else in the old one.
UPDATE "AuditLog" SET "subjectUserId" = CASE
  WHEN "entityType" = 'User' THEN "entityId"
  WHEN jsonb_typeof("newValueJson" -> 'userId') = 'string' THEN "newValueJson" ->> 'userId'
  WHEN jsonb_typeof("oldValueJson" -> 'userId') = 'string' THEN "oldValueJson" ->> 'userId'
  ELSE NULL
END;

-- Undo rows written before the undo result named the owner: take it from the import.
UPDATE "AuditLog" a SET "subjectUserId" = b."userId"
FROM "BankStatementImport" b
WHERE a."entityType" = 'BankStatementImport' AND a."subjectUserId" IS NULL AND b."id" = a."entityId";

CREATE INDEX "AuditLog_kind_createdAt_idx" ON "AuditLog"("kind", "createdAt");
CREATE INDEX "AuditLog_subjectUserId_createdAt_idx" ON "AuditLog"("subjectUserId", "createdAt");
