-- A payment into a holding (investment, FD, RD, gold, property): recorded only, invested
-- rather than spent. Deleting the holding clears the link (SET NULL), like sipId.
ALTER TABLE "Transaction"
  ADD COLUMN "investmentId" TEXT,
  ADD COLUMN "fixedDepositId" TEXT,
  ADD COLUMN "recurringDepositId" TEXT,
  ADD COLUMN "goldHoldingId" TEXT,
  ADD COLUMN "realEstateId" TEXT;

CREATE INDEX "Transaction_investmentId_idx" ON "Transaction"("investmentId");
CREATE INDEX "Transaction_fixedDepositId_idx" ON "Transaction"("fixedDepositId");
CREATE INDEX "Transaction_recurringDepositId_idx" ON "Transaction"("recurringDepositId");
CREATE INDEX "Transaction_goldHoldingId_idx" ON "Transaction"("goldHoldingId");
CREATE INDEX "Transaction_realEstateId_idx" ON "Transaction"("realEstateId");

ALTER TABLE "Transaction" ADD CONSTRAINT "Transaction_investmentId_fkey" FOREIGN KEY ("investmentId") REFERENCES "Investment"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Transaction" ADD CONSTRAINT "Transaction_fixedDepositId_fkey" FOREIGN KEY ("fixedDepositId") REFERENCES "FixedDeposit"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Transaction" ADD CONSTRAINT "Transaction_recurringDepositId_fkey" FOREIGN KEY ("recurringDepositId") REFERENCES "RecurringDeposit"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Transaction" ADD CONSTRAINT "Transaction_goldHoldingId_fkey" FOREIGN KEY ("goldHoldingId") REFERENCES "GoldHolding"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Transaction" ADD CONSTRAINT "Transaction_realEstateId_fkey" FOREIGN KEY ("realEstateId") REFERENCES "RealEstate"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- A row pays for one thing at most. Checked on both databases before adding: no existing
-- row has two of loan/policy/SIP. Subscription stays out: it was never exclusive with these.
ALTER TABLE "Transaction" ADD CONSTRAINT "transaction_one_link" CHECK (
  num_nonnulls("loanId", "insurancePolicyId", "sipId", "investmentId", "fixedDepositId",
               "recurringDepositId", "goldHoldingId", "realEstateId") <= 1
);
