CREATE TABLE "revenue_access" (
    "sessionKey" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "recipientKey" TEXT NOT NULL,
    "codeDigest" TEXT,
    "codeExpiresAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "idleExpiresAt" TIMESTAMP(3),
    CONSTRAINT "revenue_access_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "revenue_access_userId_idx" ON "revenue_access"("userId");

CREATE TABLE "revenue_throttles" (
    "key" TEXT NOT NULL PRIMARY KEY,
    "sentAt" TEXT NOT NULL,
    "failures" INTEGER NOT NULL DEFAULT 0,
    "lockedUntil" TIMESTAMP(3)
);
