-- Realistic fills: charges and slippage per position. Existing positions were
-- filled at the bare last price, so their charges are zero.
ALTER TABLE "Position" ADD COLUMN "entryFees" DOUBLE PRECISION NOT NULL DEFAULT 0,
ADD COLUMN "exitFees" DOUBLE PRECISION,
ADD COLUMN "slippageCost" DOUBLE PRECISION NOT NULL DEFAULT 0;
