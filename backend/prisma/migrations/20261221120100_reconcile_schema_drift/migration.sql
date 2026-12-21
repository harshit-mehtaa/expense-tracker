-- Reconcile remaining pre-existing Prisma schema drift (Category, Asset, RecurringRule)
-- in a single atomic transaction so `prisma migrate diff` is clean and can gate CI.
--
-- 1. Category: drop legacy per-user FK/index (`Category_userId_fkey`,
--    `Category_userId_name_type_key`), normalize any non-null `userId` to NULL,
--    losslessly disambiguate any duplicate (name, type) rows that Postgres previously
--    allowed under NULL != NULL, then create `Category_name_type_key`.
-- 2. Asset: drop legacy DEFAULT CURRENT_TIMESTAMP on `updatedAt` (managed by @updatedAt).
-- 3. RecurringRule: add missing `RecurringRule_userId_fkey` matching schema.prisma.

-- DropForeignKey
ALTER TABLE "Category" DROP CONSTRAINT IF EXISTS "Category_userId_fkey";

-- DropIndex
DROP INDEX IF EXISTS "Category_userId_name_type_key";

-- Normalize any legacy user-scoped categories into the family-shared taxonomy.
UPDATE "Category" SET "userId" = NULL WHERE "userId" IS NOT NULL;

-- Losslessly disambiguate duplicate (name, type) rows before creating the unique index.
-- Never deletes or silently merges user categories; keeps every disambiguated name <= 50
-- characters (matching routes/categories.ts validation).
DO $$
DECLARE
  rec RECORD;
  parent_name TEXT;
  suffix TEXT;
  base TEXT;
  cand TEXT;
  n INTEGER;
BEGIN
  FOR rec IN
    WITH ranked AS (
      SELECT
        "id",
        "name",
        "type",
        "parentId",
        ROW_NUMBER() OVER (
          PARTITION BY "name", "type"
          ORDER BY "isDefault" DESC, ("parentId" IS NULL) DESC, "createdAt" ASC, "id" ASC
        ) AS rn
      FROM "Category"
    )
    SELECT "id", "name", "type", "parentId"
    FROM ranked
    WHERE rn > 1
    ORDER BY "type", "name", "id"
  LOOP
    cand := NULL;

    IF rec."parentId" IS NOT NULL THEN
      SELECT rtrim(left(btrim("name"), 20)) INTO parent_name
      FROM "Category"
      WHERE "id" = rec."parentId";

      IF parent_name IS NOT NULL AND parent_name <> '' THEN
        suffix := ' (' || parent_name || ')';
        base := rtrim(left(rec."name", GREATEST(0, 50 - char_length(suffix))));
        cand := CASE WHEN base <> '' THEN base || suffix ELSE ltrim(suffix) END;
        IF EXISTS (
          SELECT 1 FROM "Category"
          WHERE "type" = rec."type" AND "name" = cand AND "id" <> rec."id"
        ) THEN
          cand := NULL;
        END IF;
      END IF;
    END IF;

    IF cand IS NULL THEN
      n := 2;
      LOOP
        suffix := ' (' || n::text || ')';
        base := rtrim(left(rec."name", GREATEST(0, 50 - char_length(suffix))));
        cand := CASE WHEN base <> '' THEN base || suffix ELSE ltrim(suffix) END;
        EXIT WHEN NOT EXISTS (
          SELECT 1 FROM "Category"
          WHERE "type" = rec."type" AND "name" = cand AND "id" <> rec."id"
        );
        n := n + 1;
      END LOOP;
    END IF;

    UPDATE "Category" SET "name" = cand WHERE "id" = rec."id";
  END LOOP;
END $$;

-- CreateIndex
CREATE UNIQUE INDEX "Category_name_type_key" ON "Category"("name", "type");

-- AlterTable
ALTER TABLE "Asset" ALTER COLUMN "updatedAt" DROP DEFAULT;

-- AddForeignKey
ALTER TABLE "RecurringRule"
  ADD CONSTRAINT "RecurringRule_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
