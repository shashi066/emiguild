-- The seed wrote CURRENT_TIMESTAMP text. Prisma saves admin edits as epoch milliseconds.
UPDATE "settings" SET "value" = 'false', "updatedAt" = CURRENT_TIMESTAMP
 WHERE ("id", "key") IN (
   ('show-emic-rewards-default', 'show_emic_rewards'),
   ('show-happy-tickets-default', 'show_happy_tickets'),
   ('show-watch-party-default', 'show_watch_party'),
   ('show-tournaments-default', 'show_tournaments')
 ) AND "value" = 'true' AND typeof("updatedAt") = 'text';
