-- Add ASSET and LIABILITY values to CategoryType to match prisma/schema.prisma.
--
-- The backend routes/services (categoryService.ts, categoryStyle.ts) and frontend UI
-- (Categories.tsx, AddCategoryDialog.tsx) already support ASSET and LIABILITY categories,
-- but 20260320000000_init only created ('INCOME', 'EXPENSE').
--
-- Kept in its own migration file (matching 20260817120000_payment_mode_netbanking and
-- 20260906090000_cash_account_type): PostgreSQL 12+ (deployment runs PG 16) allows
-- ALTER TYPE ... ADD VALUE inside a transaction as long as the new values are not used
-- in the same transaction, and IF NOT EXISTS keeps retries idempotent.

ALTER TYPE "CategoryType" ADD VALUE IF NOT EXISTS 'ASSET';
ALTER TYPE "CategoryType" ADD VALUE IF NOT EXISTS 'LIABILITY';
