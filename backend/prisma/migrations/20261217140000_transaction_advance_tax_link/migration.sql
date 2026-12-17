-- Advance tax payment link: tags an EXPENSE transaction to an Indian financial year
-- ("YYYY-YY"). Remains an expense (tax outflow, not an investment), needs no category,
-- and is mutually exclusive with loan/policy/SIP/holding links.
ALTER TABLE "Transaction"
  ADD COLUMN "advanceTaxFy" TEXT;

CREATE INDEX "Transaction_userId_advanceTaxFy_idx" ON "Transaction"("userId", "advanceTaxFy");

ALTER TABLE "Transaction" DROP CONSTRAINT "transaction_one_link";
ALTER TABLE "Transaction" ADD CONSTRAINT "transaction_one_link" CHECK (
  num_nonnulls("loanId", "insurancePolicyId", "sipId", "investmentId", "fixedDepositId",
               "recurringDepositId", "goldHoldingId", "realEstateId", "advanceTaxFy") <= 1
);

ALTER TABLE "Transaction" ADD CONSTRAINT "transaction_advance_tax_link" CHECK (
  "advanceTaxFy" IS NULL OR (
    "type" = 'EXPENSE'
    AND "transferPairId" IS NULL
    AND "refundForTransactionId" IS NULL
    AND "advanceTaxFy" ~ '^[0-9]{4}-[0-9]{2}$'
  )
);
