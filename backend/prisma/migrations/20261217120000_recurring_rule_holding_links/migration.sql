-- A recurring expense rule paying into a holding (investment, FD, RD, gold, property):
-- generated transactions carry the link (invested, not spent) and need no category.
-- Deleting the holding clears the link (SET NULL) while keeping the rule intact.
ALTER TABLE "RecurringRule"
  ADD COLUMN "investmentId" TEXT,
  ADD COLUMN "fixedDepositId" TEXT,
  ADD COLUMN "recurringDepositId" TEXT,
  ADD COLUMN "goldHoldingId" TEXT,
  ADD COLUMN "realEstateId" TEXT;

CREATE INDEX "RecurringRule_investmentId_idx" ON "RecurringRule"("investmentId");
CREATE INDEX "RecurringRule_fixedDepositId_idx" ON "RecurringRule"("fixedDepositId");
CREATE INDEX "RecurringRule_recurringDepositId_idx" ON "RecurringRule"("recurringDepositId");
CREATE INDEX "RecurringRule_goldHoldingId_idx" ON "RecurringRule"("goldHoldingId");
CREATE INDEX "RecurringRule_realEstateId_idx" ON "RecurringRule"("realEstateId");

ALTER TABLE "RecurringRule" ADD CONSTRAINT "RecurringRule_investmentId_fkey" FOREIGN KEY ("investmentId") REFERENCES "Investment"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "RecurringRule" ADD CONSTRAINT "RecurringRule_fixedDepositId_fkey" FOREIGN KEY ("fixedDepositId") REFERENCES "FixedDeposit"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "RecurringRule" ADD CONSTRAINT "RecurringRule_recurringDepositId_fkey" FOREIGN KEY ("recurringDepositId") REFERENCES "RecurringDeposit"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "RecurringRule" ADD CONSTRAINT "RecurringRule_goldHoldingId_fkey" FOREIGN KEY ("goldHoldingId") REFERENCES "GoldHolding"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "RecurringRule" ADD CONSTRAINT "RecurringRule_realEstateId_fkey" FOREIGN KEY ("realEstateId") REFERENCES "RealEstate"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- A rule links to at most one subscription or holding, and holding links are EXPENSE-only.
ALTER TABLE "RecurringRule" ADD CONSTRAINT "recurring_rule_one_link" CHECK (
  num_nonnulls(
    "subscriptionId",
    "investmentId", "fixedDepositId", "recurringDepositId", "goldHoldingId", "realEstateId"
  ) <= 1
  AND (
    num_nonnulls(
      "investmentId", "fixedDepositId", "recurringDepositId", "goldHoldingId", "realEstateId"
    ) = 0
    OR "type" = 'EXPENSE'
  )
);
