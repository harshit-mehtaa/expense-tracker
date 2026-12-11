-- Loan rate history (LoanRateChange, applied now or pending until effectiveFrom), the
-- loan's rate type / benchmark / spread, and a per-prepayment charge.
-- Hand-written from `prisma migrate diff`: the generated diff also carried known,
-- unrelated pre-existing drift (CategoryType values, Category FK/index, Asset.updatedAt
-- default, RecurringRule FK), deliberately left out here.
-- LoanPrepayment.loanId moves from RESTRICT to CASCADE: deleting a loan with a recorded
-- prepayment used to fail with a 500; the delete audit snapshot now keeps these rows.

-- CreateEnum
CREATE TYPE "LoanRateType" AS ENUM ('FIXED', 'FLOATING', 'FIXED_THEN_FLOATING');

-- CreateEnum
CREATE TYPE "RateBenchmark" AS ENUM ('REPO', 'MCLR', 'TBILL', 'OTHER');

-- CreateEnum
CREATE TYPE "RateResetRule" AS ENUM ('ON_BENCHMARK_CHANGE', 'QUARTERLY', 'HALF_YEARLY', 'YEARLY');

-- CreateEnum
CREATE TYPE "RateChangeAdjust" AS ENUM ('KEEP_EMI', 'KEEP_TENURE');

-- CreateEnum
CREATE TYPE "RateChangeReason" AS ENUM ('BENCHMARK_CHANGED', 'SPREAD_CHANGED', 'FIXED_PERIOD_ENDED', 'BANK_RESET', 'OTHER');

-- DropForeignKey
ALTER TABLE "LoanPrepayment" DROP CONSTRAINT "LoanPrepayment_loanId_fkey";

-- AlterTable
ALTER TABLE "Loan" ADD COLUMN     "fixedUntil" TIMESTAMP(3),
ADD COLUMN     "rateBenchmark" "RateBenchmark",
ADD COLUMN     "rateChangeAdjust" "RateChangeAdjust",
ADD COLUMN     "rateResetRule" "RateResetRule",
ADD COLUMN     "rateSpread" DECIMAL(5,2),
ADD COLUMN     "rateType" "LoanRateType";

-- AlterTable
ALTER TABLE "LoanPrepayment" ADD COLUMN     "chargeAmount" DECIMAL(15,2),
ADD COLUMN     "chargeTransactionId" TEXT;

-- CreateTable
CREATE TABLE "LoanRateChange" (
    "id" TEXT NOT NULL,
    "loanId" TEXT NOT NULL,
    "effectiveFrom" TIMESTAMP(3) NOT NULL,
    "reason" "RateChangeReason" NOT NULL,
    "adjust" "RateChangeAdjust" NOT NULL,
    "newRate" DECIMAL(5,2) NOT NULL,
    "oldRate" DECIMAL(5,2),
    "oldEmi" DECIMAL(15,2),
    "newEmi" DECIMAL(15,2),
    "oldTenureMonths" INTEGER,
    "newTenureMonths" INTEGER,
    "oldEndDate" TIMESTAMP(3),
    "newEndDate" TIMESTAMP(3),
    "feeAmount" DECIMAL(15,2),
    "feeTransactionId" TEXT,
    "createdByUserId" TEXT NOT NULL,
    "appliedAt" TIMESTAMP(3),
    "failedReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

CONSTRAINT "LoanRateChange_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "LoanRateChange_feeTransactionId_key" ON "LoanRateChange"("feeTransactionId");

-- CreateIndex
CREATE INDEX "LoanRateChange_loanId_effectiveFrom_idx" ON "LoanRateChange"("loanId", "effectiveFrom");

-- CreateIndex
CREATE INDEX "LoanRateChange_appliedAt_idx" ON "LoanRateChange"("appliedAt");

-- CreateIndex
CREATE UNIQUE INDEX "LoanPrepayment_chargeTransactionId_key" ON "LoanPrepayment"("chargeTransactionId");

-- AddForeignKey
ALTER TABLE "LoanPrepayment" ADD CONSTRAINT "LoanPrepayment_loanId_fkey" FOREIGN KEY ("loanId") REFERENCES "Loan"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LoanPrepayment" ADD CONSTRAINT "LoanPrepayment_chargeTransactionId_fkey" FOREIGN KEY ("chargeTransactionId") REFERENCES "Transaction"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LoanRateChange" ADD CONSTRAINT "LoanRateChange_loanId_fkey" FOREIGN KEY ("loanId") REFERENCES "Loan"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LoanRateChange" ADD CONSTRAINT "LoanRateChange_feeTransactionId_fkey" FOREIGN KEY ("feeTransactionId") REFERENCES "Transaction"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LoanRateChange" ADD CONSTRAINT "LoanRateChange_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A change is pending, applied, or failed — never applied and failed at once.
ALTER TABLE "LoanRateChange" ADD CONSTRAINT "LoanRateChange_applied_or_failed_check"
  CHECK ("appliedAt" IS NULL OR "failedReason" IS NULL);
