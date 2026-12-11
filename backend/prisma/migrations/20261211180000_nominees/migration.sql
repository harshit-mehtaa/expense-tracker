-- Nominees: who receives each holding, as the family records it.

-- CreateEnum
CREATE TYPE "NominationStatus" AS ENUM ('SET', 'NEEDS_UPDATE', 'NOT_APPLICABLE');

-- CreateEnum
CREATE TYPE "InvestmentNominationGroup" AS ENUM ('MUTUAL_FUNDS', 'DEMAT', 'FOREIGN_BROKERAGE');

-- AlterTable: a member's will, as they describe it.
ALTER TABLE "User" ADD COLUMN     "willLocation" TEXT,
ADD COLUMN     "willMadeOn" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "Nomination" (
    "id" TEXT NOT NULL,
    "userId" TEXT,
    "status" "NominationStatus" NOT NULL,
    "needsUpdateReason" TEXT,
    "nominatedOn" TIMESTAMP(3),
    "bankAccountId" TEXT,
    "fixedDepositId" TEXT,
    "recurringDepositId" TEXT,
    "investmentId" TEXT,
    "goldHoldingId" TEXT,
    "realEstateId" TEXT,
    "insurancePolicyId" TEXT,
    "assetId" TEXT,
    "investmentGroup" "InvestmentNominationGroup",
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Nomination_pkey" PRIMARY KEY ("id"),
    -- Exactly one thing nominated for: one holding, or one investment group.
    CONSTRAINT "nomination_one_target" CHECK (num_nonnulls(
        "bankAccountId", "fixedDepositId", "recurringDepositId", "investmentId",
        "goldHoldingId", "realEstateId", "insurancePolicyId", "assetId", "investmentGroup"
    ) = 1),
    -- A group is a holder's, so it names them; a holding row takes its holder from there.
    CONSTRAINT "nomination_group_has_holder" CHECK ("investmentGroup" IS NULL OR "userId" IS NOT NULL)
);

-- CreateTable
CREATE TABLE "Nominee" (
    "id" TEXT NOT NULL,
    "nominationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "relation" TEXT,
    "sharePercent" DECIMAL(5,2) NOT NULL,
    "position" INTEGER NOT NULL,

    CONSTRAINT "Nominee_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Nomination_bankAccountId_key" ON "Nomination"("bankAccountId");
CREATE UNIQUE INDEX "Nomination_fixedDepositId_key" ON "Nomination"("fixedDepositId");
CREATE UNIQUE INDEX "Nomination_recurringDepositId_key" ON "Nomination"("recurringDepositId");
CREATE UNIQUE INDEX "Nomination_investmentId_key" ON "Nomination"("investmentId");
CREATE UNIQUE INDEX "Nomination_goldHoldingId_key" ON "Nomination"("goldHoldingId");
CREATE UNIQUE INDEX "Nomination_realEstateId_key" ON "Nomination"("realEstateId");
CREATE UNIQUE INDEX "Nomination_insurancePolicyId_key" ON "Nomination"("insurancePolicyId");
CREATE UNIQUE INDEX "Nomination_assetId_key" ON "Nomination"("assetId");
CREATE UNIQUE INDEX "Nomination_userId_investmentGroup_key" ON "Nomination"("userId", "investmentGroup");
CREATE INDEX "Nominee_nominationId_idx" ON "Nominee"("nominationId");

-- AddForeignKey
ALTER TABLE "Nomination" ADD CONSTRAINT "Nomination_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Nomination" ADD CONSTRAINT "Nomination_bankAccountId_fkey" FOREIGN KEY ("bankAccountId") REFERENCES "BankAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Nomination" ADD CONSTRAINT "Nomination_fixedDepositId_fkey" FOREIGN KEY ("fixedDepositId") REFERENCES "FixedDeposit"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Nomination" ADD CONSTRAINT "Nomination_recurringDepositId_fkey" FOREIGN KEY ("recurringDepositId") REFERENCES "RecurringDeposit"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Nomination" ADD CONSTRAINT "Nomination_investmentId_fkey" FOREIGN KEY ("investmentId") REFERENCES "Investment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Nomination" ADD CONSTRAINT "Nomination_goldHoldingId_fkey" FOREIGN KEY ("goldHoldingId") REFERENCES "GoldHolding"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Nomination" ADD CONSTRAINT "Nomination_realEstateId_fkey" FOREIGN KEY ("realEstateId") REFERENCES "RealEstate"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Nomination" ADD CONSTRAINT "Nomination_insurancePolicyId_fkey" FOREIGN KEY ("insurancePolicyId") REFERENCES "InsurancePolicy"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Nomination" ADD CONSTRAINT "Nomination_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "Asset"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Nominee" ADD CONSTRAINT "Nominee_nominationId_fkey" FOREIGN KEY ("nominationId") REFERENCES "Nomination"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Backfill: each policy's free-text nominee becomes a nomination with one nominee at
-- 100%. Ids are derived from the policy id, as earlier backfills do (cuid() is Prisma's).
INSERT INTO "Nomination" ("id", "status", "insurancePolicyId", "createdAt", "updatedAt")
SELECT 'nom_' || substr(md5("id"), 1, 20), 'SET', "id", CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "InsurancePolicy"
WHERE "nomineeName" IS NOT NULL AND btrim("nomineeName") <> '';

INSERT INTO "Nominee" ("id", "nominationId", "name", "sharePercent", "position")
SELECT 'nme_' || substr(md5("id"), 1, 20), 'nom_' || substr(md5("id"), 1, 20), btrim("nomineeName"), 100.00, 0
FROM "InsurancePolicy"
WHERE "nomineeName" IS NOT NULL AND btrim("nomineeName") <> '';

-- Refuse to drop the column unless every non-blank nominee was carried across.
DO $$
DECLARE
  expected integer;
  moved integer;
BEGIN
  SELECT count(*) INTO expected FROM "InsurancePolicy"
    WHERE "nomineeName" IS NOT NULL AND btrim("nomineeName") <> '';
  SELECT count(*) INTO moved FROM "Nominee" n
    JOIN "Nomination" m ON m."id" = n."nominationId"
    JOIN "InsurancePolicy" p ON p."id" = m."insurancePolicyId"
    WHERE n."name" = btrim(p."nomineeName");
  IF expected <> moved THEN
    RAISE EXCEPTION 'nominee backfill moved % of % policy nominees', moved, expected;
  END IF;
END $$;

-- AlterTable: the policy's nominee now lives on its Nomination.
ALTER TABLE "InsurancePolicy" DROP COLUMN "nomineeName";
