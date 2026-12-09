CREATE TABLE "guess_36_tokens" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "sourceRefId" TEXT NOT NULL,
    "grantedById" TEXT,
    "earnedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "spentRunId" TEXT,
    CONSTRAINT "guess_36_tokens_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "guess_36_tokens_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "guess_36_tokens_grantedById_fkey" FOREIGN KEY ("grantedById") REFERENCES "users" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "guess_36_tokens_spentRunId_fkey" FOREIGN KEY ("spentRunId") REFERENCES "guess_36_entries" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "guess_36_tokens_sourceRefId_key" ON "guess_36_tokens" ("sourceRefId");
CREATE UNIQUE INDEX "guess_36_tokens_spentRunId_key" ON "guess_36_tokens" ("spentRunId");
CREATE INDEX "guess_36_tokens_userId_usedAt_expiresAt_idx" ON "guess_36_tokens" ("userId", "usedAt", "expiresAt");
