-- The figure a user read off a statement, kept so every later write can re-derive the
-- opening balance and leave the balance on that day as the bank stated it.
ALTER TABLE "BankAccount" ADD COLUMN "statementBalance" DECIMAL(15,2);
ALTER TABLE "BankAccount" ADD COLUMN "statementBalanceDate" TIMESTAMP(3);

-- A statement figure is an amount on a day: one without the other means nothing.
ALTER TABLE "BankAccount" ADD CONSTRAINT "BankAccount_statementBalance_pair"
  CHECK (("statementBalance" IS NULL) = ("statementBalanceDate" IS NULL));
