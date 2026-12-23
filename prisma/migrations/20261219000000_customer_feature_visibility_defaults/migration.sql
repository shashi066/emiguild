-- Keep the existing customer features visible on deploy. A missing visibility setting means hidden,
-- so seed each one as shown; an admin can switch any of them off in Settings afterwards.
INSERT INTO "settings" ("id", "key", "value", "label", "updatedAt") VALUES
  ('show-emic-rewards-default', 'show_emic_rewards', 'true', 'Show EMIC Rewards', CURRENT_TIMESTAMP),
  ('show-happy-tickets-default', 'show_happy_tickets', 'true', 'Show Happy Tickets', CURRENT_TIMESTAMP),
  ('show-watch-party-default', 'show_watch_party', 'true', 'Show Watch Party', CURRENT_TIMESTAMP),
  ('show-tournaments-default', 'show_tournaments', 'true', 'Show Tournaments', CURRENT_TIMESTAMP)
ON CONFLICT ("key") DO NOTHING;
