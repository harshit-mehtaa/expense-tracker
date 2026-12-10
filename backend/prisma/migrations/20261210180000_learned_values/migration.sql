-- Values the app filled in from history (learned tags, a memory category) are recorded
-- so they no longer vote when learning. Constant defaults: metadata-only on Postgres.
-- No backfill: rows imported before this keep their values as confirmed (there is no
-- record of which were learned). At the time of writing the live table had no active rows.

-- AlterTable
ALTER TABLE "Transaction" ADD COLUMN "learnedTags" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "Transaction" ADD COLUMN "categoryLearned" BOOLEAN NOT NULL DEFAULT false;
