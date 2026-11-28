-- Saved bookings a store can reuse, optionally created automatically on chosen weekdays.
CREATE TABLE IF NOT EXISTS booking_templates (
  id TEXT PRIMARY KEY, store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  name TEXT NOT NULL, fields TEXT NOT NULL,            -- JSON: pickup, destination, goods, pallets, kg, type, window, unloading, notes, pins
  repeat_days TEXT NOT NULL DEFAULT '',                -- weekdays 1=Mon … 7=Sun, e.g. "1,4"
  last_booked_for TEXT,                                -- last date an automatic request was created for
  created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE INDEX IF NOT EXISTS idx_tpl_store ON booking_templates(store_id);

-- Driver availability: usual working weekdays, plus one-off days on or off.
ALTER TABLE drivers ADD COLUMN work_days TEXT NOT NULL DEFAULT '1,2,3,4,5';
CREATE TABLE IF NOT EXISTS driver_availability (
  driver_id TEXT NOT NULL REFERENCES drivers(id) ON DELETE CASCADE, date TEXT NOT NULL,
  available INTEGER NOT NULL, PRIMARY KEY (driver_id, date));

-- Store rates each delivered job once; builds each driver's score.
CREATE TABLE IF NOT EXISTS ratings (
  shipment_id TEXT PRIMARY KEY REFERENCES shipments(id) ON DELETE CASCADE,
  store_id TEXT NOT NULL REFERENCES stores(id), driver_id TEXT NOT NULL REFERENCES drivers(id),
  stars INTEGER NOT NULL CHECK (stars BETWEEN 1 AND 5), comment TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE INDEX IF NOT EXISTS idx_ratings_driver ON ratings(driver_id);
CREATE INDEX IF NOT EXISTS idx_ship_created ON shipments(created_at);
