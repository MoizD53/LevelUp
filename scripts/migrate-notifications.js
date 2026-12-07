const fs = require('fs');
const path = require('path');
const { createClient } = require('@libsql/client');

function loadEnv() {
  const envPath = path.resolve(__dirname, '../.env.local');
  const env = { ...process.env };
  if (fs.existsSync(envPath)) {
    const lines = fs.readFileSync(envPath, 'utf8').split('\n');
    for (const line of lines) {
      const match = line.match(/^\s*([\w.-]+)\s*=\s*(.*)?\s*$/);
      if (match) {
        let value = (match[2] || '').trim();
        value = value.replace(/^['"](.*)['"]$/, '$1');
        env[match[1]] = value;
      }
    }
  }
  return env;
}

const env = loadEnv();
const url = env.TURSO_DATABASE_URL || env.NEXT_PUBLIC_TURSO_DATABASE_URL;
const authToken = env.TURSO_AUTH_TOKEN || env.NEXT_PUBLIC_TURSO_AUTH_TOKEN;

if (!url || !authToken) {
  console.error('Missing Turso credentials in .env.local');
  process.exit(1);
}

const client = createClient({ url, authToken });

async function run() {
  console.log('Applying owner_notifications, push_subscriptions, and server_config tables...');

  await client.execute(`
    CREATE TABLE IF NOT EXISTS owner_notifications (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      event_type TEXT NOT NULL DEFAULT 'session_start',
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      table_id TEXT,
      table_name TEXT,
      game_type TEXT,
      player_name TEXT,
      started_at TEXT,
      created_by TEXT,
      is_read INTEGER NOT NULL DEFAULT 0,
      read_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(session_id, event_type)
    )
  `);

  await client.execute(`
    CREATE TABLE IF NOT EXISTS push_subscriptions (
      id TEXT PRIMARY KEY,
      endpoint TEXT NOT NULL UNIQUE,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      owner_username TEXT NOT NULL DEFAULT 'Owner',
      user_agent TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  await client.execute(`
    CREATE TABLE IF NOT EXISTS server_config (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  await client.execute('CREATE INDEX IF NOT EXISTS idx_owner_notif_unread ON owner_notifications(is_read, created_at DESC)');
  await client.execute('CREATE INDEX IF NOT EXISTS idx_push_sub_active ON push_subscriptions(is_active)');

  const notifCount = await client.execute('SELECT count(*) as cnt FROM owner_notifications');
  const subCount = await client.execute('SELECT count(*) as cnt FROM push_subscriptions');
  console.log('owner_notifications count:', notifCount.rows);
  console.log('push_subscriptions count:', subCount.rows);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
