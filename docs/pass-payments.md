# Hosted pass payments

The seven products under `/passes` use one-time Razorpay Payment Links. Checkout opens in the same tab. An authenticated customer can resume an unpaid link, recheck a returned purchase, or cancel an unpaid link. A verified capture issues the pass under **My Passes**. The hosted return and webhook share the same settlement transaction. Staff can find receipts, refunds and exceptions under **Admin → Payments** and manage the linked pass under **Admin → Passes**.

## Test and release

1. Apply the additive migrations `20261201000000_pass_purchases`, `20261202000000_pass_purchase_deal` and `20261203000000_pass_purchase_renewal` (in that order) using the production Prisma deployment command; the production build runs `prisma migrate deploy`. For a disposable local SQLite database, use `prisma db push --schema=prisma/schema.prisma`.
2. In an isolated Test Mode environment, set `RAZORPAY_MODE=test`, the test credentials in `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET`, the test `RAZORPAY_WEBHOOK_SECRET`, and the callback origin in `AUTH_URL` or `NEXTAUTH_URL`. Open sales in **Admin → Payments**, then complete a test checkout and confirm delivery.
3. In the EmiGuild Vercel production environment, set `RAZORPAY_MODE=live`, the matching live credentials, the EmiGuild webhook secret, and the production origin. Redeploy with those values. Purchase and refund information is available at `/passes/terms`.
4. Add `https://emiguild.in/api/payments/razorpay/webhook` in Razorpay with the EmiGuild webhook secret. Subscribe to `payment_link.paid`, `payment.captured`, `refund.processed`, and `payment.dispute.created`. Confirm automatic capture and webhook delivery. Keep the EmiGuildWars endpoint registered on the shared account.
5. In **Admin → Payments**, select **Resume new online sales**. Pausing sales preserves reconciliation of pending payments and refunds. A full refund revokes an active pass automatically. Staff check any hours already used. A partial refund or a dispute holds the purchase in **Needs review**.

Pricing (founder decisions, 2 December 2026; see docs/team/decision-log.md):

- Everyday prices live in `lib/pass-catalog.ts` and can be overridden in **Admin → Passes**, never below the floor (₹75/hr PS5, ₹150/hr racing). Each pass has a list price set so the everyday price is at least 10% below it. Cards show the list price only on the day's deal.
- **Renewal price** (`lib/pass-renewal.ts`): 10% off everyday for the same or a bigger hour pass of the same station type, bought within 7 days of a paid pass ending (before or after) or with 3 hours or fewer left. Worked out inside the purchase transaction in `lib/pass-payments/store.ts`; each old pass earns it once (`PassPurchase.renewalOfPassId`, migration `20261203000000_pass_purchase_renewal`). One discount per purchase: the cheaper of the deal and the renewal price.
- **Daily deal:** settings `pass_deal_enabled` and `pass_deal_pool` (edited in **Admin → Settings → Home Popup**, default pool: the five hour passes). The first request of each IST day picks one pass and a random 35–50% off what its hours cost at the lowest walk-in rate (memberships: off their list price), never below the floor and always below everyday, keyed by `AUTH_SECRET` so it cannot be predicted (no deal is offered in production without the secret). The pick and its price are stored once in `pass_deal:YYYY-MM-DD`, so staff edits during the day cannot change it and past deals stay on record.
- The homepage popup, `/passes` and checkout all price through `loadPassPricing` (`lib/pass-pricing.ts`). Each purchase records `dealPercent`, `listPricePaise` and `everydayPricePaise`. A deal payment link closes at the deal's midnight end (never sooner than Razorpay's 15-minute minimum).
- Guests sign in before reviewing a purchase.

Run `npm run test:pass-payments` with Node.js 24 and the SQLite Prisma client. The suite uses a temporary database and mocked Razorpay responses. With Playwright and Chrome installed, run `node test/passes/pass-checkout-browser.cjs` for browser checkout coverage.
