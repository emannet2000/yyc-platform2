-- Multiple stops: extra drop-offs on the way to the final destination, in order.
CREATE TABLE IF NOT EXISTS shipment_stops (
  id TEXT PRIMARY KEY, shipment_id TEXT NOT NULL REFERENCES shipments(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL, address TEXT NOT NULL, lat REAL, lng REAL,
  recipient TEXT, note TEXT, completed_at TEXT, UNIQUE (shipment_id, seq));
ALTER TABLE shipment_photos ADD COLUMN stop_id TEXT REFERENCES shipment_stops(id) ON DELETE SET NULL;

-- Driver documents: licence, insurance, registration… with expiry dates.
CREATE TABLE IF NOT EXISTS driver_documents (
  id TEXT PRIMARY KEY, driver_id TEXT NOT NULL REFERENCES drivers(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('licence','insurance','registration','other')),
  number TEXT, expires_on TEXT, file TEXT NOT NULL, mime TEXT NOT NULL, bytes INTEGER NOT NULL,
  uploaded_at TEXT NOT NULL DEFAULT (datetime('now')), verified_at TEXT, verified_by TEXT REFERENCES users(id));
CREATE INDEX IF NOT EXISTS idx_docs_driver ON driver_documents(driver_id, kind);
