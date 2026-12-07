-- CreateTable
CREATE TABLE "Backtest" (
    "id" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'queued',
    "strategy" TEXT NOT NULL,
    "params" JSONB NOT NULL,
    "symbols" TEXT[],
    "interval" TEXT NOT NULL,
    "from" TIMESTAMP(3) NOT NULL,
    "to" TIMESTAMP(3) NOT NULL,
    "initialCapital" DOUBLE PRECISION NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "durationMs" INTEGER,
    "error" TEXT,
    "summary" JSONB,
    "equityCurve" JSONB,
    "benchmarkCurve" JSONB,
    "trades" JSONB,

    CONSTRAINT "Backtest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Backtest_createdAt_idx" ON "Backtest"("createdAt");
