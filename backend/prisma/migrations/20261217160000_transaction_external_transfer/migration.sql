-- One-sided transfer to/from an untracked account: optional external account label
-- stored on the single transfer leg. Only valid when transferPairId is set and the
-- trimmed label is non-empty.
ALTER TABLE "Transaction"
  ADD COLUMN "transferExternalAccount" TEXT;

ALTER TABLE "Transaction" ADD CONSTRAINT "transaction_external_transfer" CHECK (
  "transferExternalAccount" IS NULL OR (
    "transferPairId" IS NOT NULL
    AND length(btrim("transferExternalAccount")) > 0
    AND char_length(btrim("transferExternalAccount")) <= 120
  )
);
