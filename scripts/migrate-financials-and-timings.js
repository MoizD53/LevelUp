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
  console.log('Applying non-destructive schema additions (club_settings, payment_transactions)...');

  await client.execute(`
    CREATE TABLE IF NOT EXISTS club_settings (
      id TEXT PRIMARY KEY,
      opening_time TEXT NOT NULL DEFAULT '10:00',
      closing_time TEXT NOT NULL DEFAULT '02:00',
      allow_overnight INTEGER NOT NULL DEFAULT 1,
      timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
      updated_by TEXT DEFAULT 'owner',
      updated_at TEXT DEFAULT (datetime('now'))
    )
  `);

  await client.execute(`
    INSERT OR IGNORE INTO club_settings (id, opening_time, closing_time, allow_overnight, timezone, updated_by)
    VALUES ('default', '10:00', '02:00', 1, 'Asia/Kolkata', 'system')
  `);

  await client.execute(`
    CREATE TABLE IF NOT EXISTS payment_transactions (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      transaction_type TEXT NOT NULL CHECK (transaction_type IN ('advance', 'settlement', 'udhar_collection', 'cafe', 'refund', 'void')),
      amount REAL NOT NULL,
      cash_amount REAL NOT NULL DEFAULT 0,
      upi_amount REAL NOT NULL DEFAULT 0,
      payment_method TEXT NOT NULL,
      upi_reference TEXT,
      notes TEXT,
      recorded_by TEXT DEFAULT 'manager',
      recorded_at TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now'))
    )
  `);

  await client.execute('CREATE INDEX IF NOT EXISTS idx_payment_tx_session ON payment_transactions(session_id)');
  await client.execute('CREATE INDEX IF NOT EXISTS idx_payment_tx_recorded_at ON payment_transactions(recorded_at)');
  await client.execute('CREATE INDEX IF NOT EXISTS idx_sessions_started_at ON sessions(started_at)');
  await client.execute('CREATE INDEX IF NOT EXISTS idx_expenses_date ON expenses(expense_date)');

  const settingsRes = await client.execute('SELECT * FROM club_settings');
  console.log('club_settings:', settingsRes.rows);
  const txRes = await client.execute('SELECT count(*) as cnt FROM payment_transactions');
  console.log('payment_transactions count:', txRes.rows);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
