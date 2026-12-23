CREATE TABLE "signal_relay_runs" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "stage" INTEGER NOT NULL,
    "commitment" TEXT NOT NULL,
    "serverSeed" TEXT NOT NULL,
    "clientSeed" TEXT NOT NULL,
    "rulesSnapshot" TEXT NOT NULL,
    "expiresAt" DATETIME NOT NULL,
    "settlesAt" DATETIME NOT NULL,
    "startedAt" DATETIME NOT NULL,
    "settledAt" DATETIME,
    CONSTRAINT "signal_relay_runs_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "signal_relay_runs_userId_day_key" ON "signal_relay_runs"("userId", "day");
