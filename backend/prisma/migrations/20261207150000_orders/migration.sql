-- CreateTable
CREATE TABLE "Order" (
    "id" TEXT NOT NULL,
    "modelId" TEXT NOT NULL,
    "symbol" TEXT NOT NULL,
    "side" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "quantity" DOUBLE PRECISION NOT NULL,
    "triggerPrice" DOUBLE PRECISION NOT NULL,
    "stopLoss" DOUBLE PRECISION NOT NULL,
    "takeProfit" DOUBLE PRECISION NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "reasoning" TEXT NOT NULL,
    "statusReason" TEXT,
    "fillPrice" DOUBLE PRECISION,
    "positionId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Order_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Order_status_symbol_idx" ON "Order"("status", "symbol");

-- CreateIndex
CREATE INDEX "Order_modelId_createdAt_idx" ON "Order"("modelId", "createdAt");

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_modelId_fkey" FOREIGN KEY ("modelId") REFERENCES "AgentModel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- At most one working order per model and symbol (pending or being filled).
CREATE UNIQUE INDEX "Order_one_working_per_symbol" ON "Order" ("modelId", "symbol") WHERE "status" IN ('pending', 'triggered');

-- Only legal statuses.
ALTER TABLE "Order" ADD CONSTRAINT "Order_status_valid" CHECK ("status" IN ('pending', 'triggered', 'filled', 'rejected', 'cancelled', 'expired'));
