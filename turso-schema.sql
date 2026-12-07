-- LEVEL UP — Turso libSQL Master Schema
-- Run via: node scripts/migrate-turso.js

CREATE TABLE IF NOT EXISTS club_tables (
  id TEXT PRIMARY KEY,
  number INTEGER NOT NULL,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('Royal', 'Snooker', 'Pool')),
  status TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'playing', 'paused', 'maintenance')),
  hourly_rate REAL NOT NULL DEFAULT 250.00,
  min_fee REAL NOT NULL DEFAULT 50.00,
  current_player TEXT,
  current_phone TEXT,
  game_type TEXT,
  player_count INTEGER DEFAULT 2,
  session_started_at TEXT,
  scheduled_end_at TEXT,
  duration_choice TEXT,
  current_session_id TEXT,
  notes TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS table_pricing (
  id TEXT PRIMARY KEY,
  category TEXT NOT NULL UNIQUE,
  rate_30m REAL NOT NULL,
  rate_60m REAL NOT NULL,
  slot1_mins INTEGER DEFAULT 30,
  slot2_mins INTEGER DEFAULT 60,
  updated_by TEXT DEFAULT 'owner',
  updated_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('Drinks', 'Snacks', 'Other')),
  price REAL NOT NULL DEFAULT 0.00,
  cost_price REAL NOT NULL DEFAULT 0.00,
  active INTEGER NOT NULL DEFAULT 1,
  stock_count INTEGER DEFAULT 100,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  table_id TEXT,
  table_name TEXT NOT NULL,
  table_kind TEXT DEFAULT 'Snooker',
  game_type TEXT,
  customer_name TEXT NOT NULL DEFAULT 'Walk-in Player',
  customer_phone TEXT,
  player_count INTEGER DEFAULT 2,
  loser_name TEXT,
  extra_player_fee REAL DEFAULT 0.0,
  hourly_rate REAL NOT NULL,
  rate_snapshot REAL DEFAULT 350.0,
  started_at TEXT NOT NULL DEFAULT (datetime('now')),
  ended_at TEXT,
  duration_minutes INTEGER DEFAULT 0,
  table_amount REAL NOT NULL DEFAULT 0.00,
  items_amount REAL NOT NULL DEFAULT 0.00,
  discount_amount REAL NOT NULL DEFAULT 0.00,
  discount_reason TEXT,
  final_total REAL NOT NULL DEFAULT 0.00,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'completed', 'voided')),
  paid INTEGER NOT NULL DEFAULT 0,
  payment_status TEXT DEFAULT 'Unpaid' CHECK (payment_status IN ('Unpaid', 'Partially Paid', 'Paid')),
  payment_method TEXT CHECK (payment_method IN ('cash', 'upi', 'card', 'split', 'udhar')),
  created_by TEXT DEFAULT 'staff',
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS session_items (
  id TEXT PRIMARY KEY,
  session_id TEXT REFERENCES sessions(id) ON DELETE CASCADE,
  product_id TEXT,
  product_name TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 1,
  unit_price REAL NOT NULL DEFAULT 0.00,
  total_price REAL NOT NULL DEFAULT 0.00,
  added_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS expenses (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  category TEXT NOT NULL,
  amount REAL NOT NULL,
  expense_date TEXT NOT NULL,
  payment_method TEXT NOT NULL CHECK (payment_method IN ('cash', 'upi', 'bank_transfer', 'card')),
  paid_to TEXT NOT NULL,
  notes TEXT,
  receipt_url TEXT,
  created_by TEXT NOT NULL DEFAULT 'owner',
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  action TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'staff',
  target_id TEXT,
  details TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS club_settings (
  id TEXT PRIMARY KEY,
  opening_time TEXT NOT NULL DEFAULT '10:00',
  closing_time TEXT NOT NULL DEFAULT '02:00',
  allow_overnight INTEGER NOT NULL DEFAULT 1,
  timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  updated_by TEXT DEFAULT 'owner',
  updated_at TEXT DEFAULT (datetime('now'))
);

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
);

CREATE INDEX IF NOT EXISTS idx_sessions_started_at ON sessions(started_at);
CREATE INDEX IF NOT EXISTS idx_sessions_table_id ON sessions(table_id);
CREATE INDEX IF NOT EXISTS idx_sessions_created_by ON sessions(created_by);
CREATE INDEX IF NOT EXISTS idx_expenses_date ON expenses(expense_date);
CREATE INDEX IF NOT EXISTS idx_expenses_category ON expenses(category);
CREATE INDEX IF NOT EXISTS idx_payment_tx_session ON payment_transactions(session_id);
CREATE INDEX IF NOT EXISTS idx_payment_tx_recorded_at ON payment_transactions(recorded_at);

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
);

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
);

CREATE TABLE IF NOT EXISTS server_config (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_owner_notif_unread ON owner_notifications(is_read, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_push_sub_active ON push_subscriptions(is_active);
