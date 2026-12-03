-- DropIndex
DROP INDEX "Decision_symbol_idx";

-- AlterTable
ALTER TABLE "Instrument" ADD COLUMN     "dataSource" TEXT NOT NULL DEFAULT 'yahoo',
ADD COLUMN     "expiry" TIMESTAMP(3),
ADD COLUMN     "kiteSymbol" TEXT,
ADD COLUMN     "kiteToken" INTEGER,
ALTER COLUMN "yahooSymbol" DROP NOT NULL;

-- AlterTable
ALTER TABLE "Quote" ADD COLUMN     "oi" DOUBLE PRECISION;

-- CreateTable
CREATE TABLE "MarketHoliday" (
    "date" DATE NOT NULL,
    "description" TEXT NOT NULL,

    CONSTRAINT "MarketHoliday_pkey" PRIMARY KEY ("date")
);

-- CreateIndex
CREATE INDEX "Decision_at_idx" ON "Decision"("at");

-- CreateIndex
CREATE INDEX "Decision_symbol_at_idx" ON "Decision"("symbol", "at");

-- CreateIndex
CREATE INDEX "Instrument_assetClass_idx" ON "Instrument"("assetClass");

-- CreateIndex
CREATE INDEX "PortfolioSnapshot_at_idx" ON "PortfolioSnapshot"("at");

-- CreateIndex
CREATE INDEX "Position_status_symbol_idx" ON "Position"("status", "symbol");

-- One open position per model and symbol, enforced by the database so two
-- concurrent workers can never both open the same position.
CREATE UNIQUE INDEX "Position_one_open_per_symbol" ON "Position" ("modelId", "symbol") WHERE "status" = 'open';

-- Cash can never go negative, whatever the code path.
ALTER TABLE "AgentModel" ADD CONSTRAINT "AgentModel_cash_non_negative" CHECK ("cash" >= 0);
