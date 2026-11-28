PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, role TEXT NOT NULL CHECK (role IN ('store','driver','broker')),
  email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, name TEXT NOT NULL, phone TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS stores (
  id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  address TEXT, contact TEXT, hours TEXT);
CREATE TABLE IF NOT EXISTS drivers (
  id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  truck TEXT, plate TEXT, type TEXT, kg INTEGER, pallets INTEGER, area TEXT,
  liftgate INTEGER NOT NULL DEFAULT 0, approved INTEGER NOT NULL DEFAULT 0, approved_at TEXT);
CREATE TABLE IF NOT EXISTS shipments (
  id TEXT PRIMARY KEY, store_id TEXT NOT NULL REFERENCES stores(id),
  driver_id TEXT REFERENCES drivers(id), offered_to TEXT REFERENCES drivers(id),
  status TEXT NOT NULL, pickup TEXT NOT NULL, destination TEXT NOT NULL, goods TEXT NOT NULL,
  pallets INTEGER NOT NULL, kg INTEGER NOT NULL, type TEXT NOT NULL,
  requested_date TEXT, window TEXT, unloading TEXT, notes TEXT,
  price_cents INTEGER, rate_cents INTEGER, quote_version INTEGER NOT NULL DEFAULT 1,
  pod TEXT, recipient TEXT, arrived_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS quote_archive (
  id TEXT PRIMARY KEY, shipment_id TEXT NOT NULL REFERENCES shipments(id) ON DELETE CASCADE,
  version INTEGER NOT NULL, price_cents INTEGER, rate_cents INTEGER,
  destination TEXT, kg INTEGER, pallets INTEGER, status TEXT, reason TEXT NOT NULL,
  archived_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS shipment_events (
  id TEXT PRIMARY KEY, shipment_id TEXT NOT NULL REFERENCES shipments(id) ON DELETE CASCADE,
  text TEXT NOT NULL, actor_id TEXT, actor_label TEXT NOT NULL, source TEXT NOT NULL DEFAULT 'api',
  recorded_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS shipment_issues (
  id TEXT PRIMARY KEY, shipment_id TEXT NOT NULL REFERENCES shipments(id) ON DELETE CASCADE,
  reason TEXT NOT NULL, note TEXT NOT NULL, reported_by TEXT NOT NULL,
  resolved INTEGER NOT NULL DEFAULT 0, resolution TEXT, resolved_by TEXT, resolved_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS tracking_snapshots (
  id TEXT PRIMARY KEY, driver_id TEXT NOT NULL REFERENCES drivers(id) ON DELETE CASCADE,
  lat REAL, lng REAL, accuracy_m REAL, fresh INTEGER NOT NULL DEFAULT 1,
  simulated INTEGER NOT NULL DEFAULT 1, recorded_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE INDEX IF NOT EXISTS idx_ship_store ON shipments(store_id);
CREATE INDEX IF NOT EXISTS idx_ship_driver ON shipments(driver_id);
CREATE INDEX IF NOT EXISTS idx_ship_status ON shipments(status);
CREATE INDEX IF NOT EXISTS idx_events_ship ON shipment_events(shipment_id);
CREATE INDEX IF NOT EXISTS idx_track_driver ON tracking_snapshots(driver_id, recorded_at DESC);
