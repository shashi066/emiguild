CREATE TABLE "play_time_credits" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "sourceRefId" TEXT NOT NULL,
    "minutes" INTEGER NOT NULL CHECK ("minutes" > 0),
    "remaining" INTEGER NOT NULL CHECK ("remaining" >= 0 AND "remaining" <= "minutes"),
    "earnedAt" TIMESTAMP(3) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "play_time_credits_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "play_time_credits_source_sourceRefId_key" ON "play_time_credits"("source", "sourceRefId");
CREATE INDEX "play_time_credits_userId_expiresAt_idx" ON "play_time_credits"("userId", "expiresAt");

CREATE TABLE "play_time_redemptions" (
    "bookingId" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "minutes" INTEGER NOT NULL CHECK ("minutes" > 0),
    "allocations" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX "play_time_redemptions_userId_idx" ON "play_time_redemptions"("userId");
