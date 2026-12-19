-- Only undo the four defaults from the preceding migration. Preserve both
-- pre-existing settings and subsequent admin edits to those seeded rows.
DO $$
DECLARE
  seeded_from timestamp;
  seeded_until timestamp;
BEGIN
  IF to_regclass('_prisma_migrations') IS NOT NULL THEN
    -- Match the seed's CURRENT_TIMESTAMP cast to settings.updatedAt in the session timezone.
    SELECT date_trunc('milliseconds', started_at::timestamp),
           finished_at::timestamp(3)
      INTO seeded_from, seeded_until
      FROM "_prisma_migrations"
     WHERE migration_name = '20261219000000_customer_feature_visibility_defaults'
       AND finished_at IS NOT NULL AND rolled_back_at IS NULL
     ORDER BY finished_at DESC LIMIT 1;
  ELSE
    -- Standalone SQL fixtures apply the migration chain without a Prisma ledger.
    seeded_from := '-infinity';
    seeded_until := 'infinity';
  END IF;

  UPDATE "settings" SET "value" = 'false', "updatedAt" = CURRENT_TIMESTAMP
   WHERE ("id", "key") IN (
     ('show-emic-rewards-default', 'show_emic_rewards'),
     ('show-happy-tickets-default', 'show_happy_tickets'),
     ('show-watch-party-default', 'show_watch_party'),
     ('show-tournaments-default', 'show_tournaments')
   ) AND "value" = 'true' AND "updatedAt" BETWEEN seeded_from AND seeded_until;
END $$;
