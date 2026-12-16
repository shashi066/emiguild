# Vault and Messaging verification

Run `npm run test:lifecycle`. Database tests require `LIFECYCLE_DB_TESTS=1` and a disposable SQLite database whose filename includes `lifecycle-test`. HTTP tests additionally require `LIFECYCLE_TEST_URL` and a test server using that database. Never run fixtures against player data. Leave Gmail credentials empty; delivery tests inject a fake transport.

## Messaging / Mail

Admin → Customers → Messaging / Mail (`/admin/lifecycle`) has campaign switches and an admin-only test send. Player Preview and its lookup/API remain removed. Loading/saving settings never sends mail.
The restored daily schedule targets 18:00 IST and requires the existing `CRON_SECRET` bearer token; absent/incorrect authentication is rejected before database work. Mail uses existing Gmail credentials and AUTH_SECRET, and automatic delivery is production-only.
Visits outside admin pages are throttled to five minutes on client/server and pause promotional mail for 72 hours. Campaigns share a rolling seven-day cap, durable reservations, and unsubscribe suppression. Interrupted/ambiguous sends are not automatically retried. Both switches off skips player evaluation.
Use fake transport tests for delivery caps/concurrency and HTTP tests for admin authorization, origin validation, cron authentication and visit throttling. No real email is sent by the test suite.

## My Rewards

The private `/api/vault` endpoint settles overdue Guess 36 and Balloon rounds before listing usable tickets. Expanding reward history loads `/api/vault?history=1` on demand. Check that history excludes active tickets and hides expired and redeemed codes. The separate lifecycle evaluator still reads full game progress for messaging.

Both Home bells share a single `/api/vault/summary` reader per signed-in account while Home is mounted. This read-only endpoint returns only `pendingCount` and counts each unused, unexpired ticket. Tokens and unfinished games do not count. The client reuses results for 15 seconds on focus and visibility events. Verify that returning Home after redemption updates the count without polling.
No new schema migration. Booking/password-reset transports and existing unsubscribe links remain unchanged.
