const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { DatabaseSync } = require('node:sqlite');
const test = require('node:test');

const migration = name => readFileSync('prisma/migrations/' + name + '/migration.sqlite.sql', 'utf8');
const seed = migration('20261219000000_customer_feature_visibility_defaults');
const restore = migration('20261219010000_restore_hidden_customer_defaults');

test('customer defaults hide new features and preserve existing settings and subsequent admin edits', t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec('CREATE TABLE settings (id TEXT PRIMARY KEY, key TEXT UNIQUE, value TEXT, label TEXT, updatedAt DATETIME)');
  const values = () => Object.fromEntries(db.prepare('SELECT key, value FROM settings').all().map(row => [row.key, row.value]));
  db.exec(seed);
  db.exec(restore);
  assert.deepEqual(values(), {
    show_emic_rewards: 'false', show_happy_tickets: 'false', show_watch_party: 'false', show_tournaments: 'false',
  });

  db.exec(`DELETE FROM settings;
    INSERT INTO settings (id, key, value) VALUES ('admin1', 'show_emic_rewards', 'true'), ('admin2', 'show_watch_party', 'false');`);
  db.exec(seed);
  db.prepare("UPDATE settings SET value = 'true', updatedAt = ? WHERE key = 'show_tournaments'").run(Date.now());
  db.exec(restore);
  assert.deepEqual(values(), {
    show_emic_rewards: 'true', show_happy_tickets: 'false', show_watch_party: 'false', show_tournaments: 'true',
  });
});
