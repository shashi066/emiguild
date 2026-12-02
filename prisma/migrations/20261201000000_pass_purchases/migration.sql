-- CreateTable
CREATE TABLE "pass_purchases" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "passType" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "amountPaise" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "totalHours" INTEGER NOT NULL,
    "validityDays" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'CREATING',
    "openKey" TEXT,
    "linkId" TEXT,
    "linkUrl" TEXT,
    "linkExpiresAt" TIMESTAMP(3),
    "orderId" TEXT,
    "paymentId" TEXT,
    "passId" TEXT,
    "refundedPaise" INTEGER NOT NULL DEFAULT 0,
    "fulfilledAt" TIMESTAMP(3),
    "reviewReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pass_purchases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pass_payment_events" (
    "id" TEXT NOT NULL,
    "purchaseId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "paymentId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pass_payment_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "pass_purchases_openKey_key" ON "pass_purchases"("openKey");

-- CreateIndex
CREATE UNIQUE INDEX "pass_purchases_linkId_key" ON "pass_purchases"("linkId");

-- CreateIndex
CREATE UNIQUE INDEX "pass_purchases_orderId_key" ON "pass_purchases"("orderId");

-- CreateIndex
CREATE UNIQUE INDEX "pass_purchases_paymentId_key" ON "pass_purchases"("paymentId");

-- CreateIndex
CREATE UNIQUE INDEX "pass_purchases_passId_key" ON "pass_purchases"("passId");

-- CreateIndex
CREATE INDEX "pass_purchases_userId_mode_createdAt_idx" ON "pass_purchases"("userId", "mode", "createdAt");

-- CreateIndex
CREATE INDEX "pass_purchases_mode_status_createdAt_idx" ON "pass_purchases"("mode", "status", "createdAt");

-- CreateIndex
CREATE INDEX "pass_purchases_createdAt_idx" ON "pass_purchases"("createdAt");

-- CreateIndex
CREATE INDEX "pass_payment_events_purchaseId_createdAt_idx" ON "pass_payment_events"("purchaseId", "createdAt");

