-- Undo a bank-statement import as one batch: every row an import creates now records
-- the import's id. Rows imported before this migration keep importId NULL, so those
-- older imports cannot be undone (there is no reliable way to recover the link).

-- AlterTable
ALTER TABLE "BankStatementImport" ADD COLUMN "undoneAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Transaction" ADD COLUMN "importId" TEXT;

-- CreateIndex
CREATE INDEX "Transaction_importId_idx" ON "Transaction"("importId");

-- AddForeignKey
ALTER TABLE "Transaction" ADD CONSTRAINT "Transaction_importId_fkey" FOREIGN KEY ("importId") REFERENCES "BankStatementImport"("id") ON DELETE SET NULL ON UPDATE CASCADE;
