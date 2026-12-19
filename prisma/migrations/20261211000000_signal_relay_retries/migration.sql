DROP INDEX "signal_relay_runs_userId_day_key";
CREATE INDEX "signal_relay_runs_userId_day_startedAt_idx" ON "signal_relay_runs"("userId", "day", "startedAt");
