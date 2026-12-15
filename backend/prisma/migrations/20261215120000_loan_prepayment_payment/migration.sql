-- LoanPrepayment.transactionId: the loan-linked EXPENSE that paid the prepayment.
-- Loan links become record-only (an EMI link no longer moves outstandingBalance); the
-- prepayment's own payment is the one linked row that did, so it has to be known.

-- AlterTable
ALTER TABLE "LoanPrepayment" ADD COLUMN "transactionId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "LoanPrepayment_transactionId_key" ON "LoanPrepayment"("transactionId");

-- AddForeignKey
ALTER TABLE "LoanPrepayment" ADD CONSTRAINT "LoanPrepayment_transactionId_fkey" FOREIGN KEY ("transactionId") REFERENCES "Transaction"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Backfill: pair each existing prepayment with its payment, one to one. A payment is a
-- live EXPENSE of the loan's owner, linked to the loan, for the same amount on the same
-- IST day. Within each (loan, day, amount) group the nth prepayment takes the nth
-- payment, both in creation order, so two equal prepayments on one day never claim the
-- same row. A prepayment left unpaired keeps a null transactionId; cash flow still
-- subtracts it from the EMI total by amount.
WITH p AS (
  SELECT lp."id", lp."loanId", lp."amount",
         ((lp."date" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Kolkata')::date AS day,
         ROW_NUMBER() OVER (
           PARTITION BY lp."loanId", lp."amount", ((lp."date" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Kolkata')::date
           ORDER BY lp."createdAt", lp."id"
         ) AS n
  FROM "LoanPrepayment" lp
),
t AS (
  SELECT tx."id", tx."loanId", tx."amount",
         ((tx."date" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Kolkata')::date AS day,
         ROW_NUMBER() OVER (
           PARTITION BY tx."loanId", tx."amount", ((tx."date" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Kolkata')::date
           ORDER BY tx."createdAt", tx."id"
         ) AS n
  FROM "Transaction" tx
  JOIN "Loan" l ON l."id" = tx."loanId"
  WHERE tx."type" = 'EXPENSE' AND tx."deletedAt" IS NULL AND tx."userId" = l."userId"
)
UPDATE "LoanPrepayment" lp
SET "transactionId" = t."id"
FROM p JOIN t ON t."loanId" = p."loanId" AND t."amount" = p."amount" AND t.day = p.day AND t.n = p.n
WHERE lp."id" = p."id";
