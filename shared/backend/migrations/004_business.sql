-- Notifications: in-app inbox, plus email/SMS when configured and the user wants them.
ALTER TABLE users ADD COLUMN notify_email INTEGER NOT NULL DEFAULT 1;
ALTER TABLE users ADD COLUMN notify_sms INTEGER NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  shipment_id TEXT REFERENCES shipments(id) ON DELETE CASCADE, kind TEXT NOT NULL,
  title TEXT NOT NULL, body TEXT NOT NULL, link TEXT,
  email_status TEXT, sms_status TEXT, read_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE INDEX IF NOT EXISTS idx_notif_user ON notifications(user_id, created_at DESC);

-- Money: an invoice to the store and a payout to the driver for every delivered job.
CREATE TABLE IF NOT EXISTS invoices (
  id TEXT PRIMARY KEY, number TEXT NOT NULL UNIQUE, shipment_id TEXT NOT NULL UNIQUE REFERENCES shipments(id),
  store_id TEXT NOT NULL REFERENCES stores(id),
  subtotal_cents INTEGER NOT NULL, gst_cents INTEGER NOT NULL, total_cents INTEGER NOT NULL,
  issued_at TEXT NOT NULL DEFAULT (datetime('now')), due_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'unpaid' CHECK (status IN ('unpaid','paid','void')),
  paid_at TEXT, paid_method TEXT, paid_ref TEXT, recorded_by TEXT REFERENCES users(id));
CREATE INDEX IF NOT EXISTS idx_inv_store ON invoices(store_id, status);
CREATE TABLE IF NOT EXISTS payouts (
  id TEXT PRIMARY KEY, shipment_id TEXT NOT NULL UNIQUE REFERENCES shipments(id),
  driver_id TEXT NOT NULL REFERENCES drivers(id), amount_cents INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')), paid_at TEXT, paid_method TEXT, paid_ref TEXT,
  recorded_by TEXT REFERENCES users(id));
CREATE INDEX IF NOT EXISTS idx_pay_driver ON payouts(driver_id, status);
INSERT OR IGNORE INTO counters(name,n) VALUES('invoice',0);

-- Public tracking link for the person receiving the goods (no login).
ALTER TABLE shipments ADD COLUMN track_token TEXT;
UPDATE shipments SET track_token=lower(hex(randomblob(12))) WHERE track_token IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_ship_token ON shipments(track_token);

-- Receiver signature is stored like a photo: rebuild the table to allow the new kind.
CREATE TABLE shipment_photos_new (
  id TEXT PRIMARY KEY, shipment_id TEXT NOT NULL REFERENCES shipments(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('pickup','delivery','signature','issue','other','document')),
  issue_id TEXT REFERENCES shipment_issues(id) ON DELETE SET NULL,
  file TEXT NOT NULL, mime TEXT NOT NULL, bytes INTEGER NOT NULL,
  lat REAL, lng REAL, note TEXT, uploaded_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')));
INSERT INTO shipment_photos_new SELECT * FROM shipment_photos;
DROP TABLE shipment_photos;
ALTER TABLE shipment_photos_new RENAME TO shipment_photos;
CREATE INDEX IF NOT EXISTS idx_photos_ship ON shipment_photos(shipment_id);

-- Automatic alerts (late, signal lost, waiting too long). One open alert per shipment and kind.
CREATE TABLE IF NOT EXISTS alerts (
  id TEXT PRIMARY KEY, shipment_id TEXT REFERENCES shipments(id) ON DELETE CASCADE,
  driver_id TEXT REFERENCES drivers(id) ON DELETE CASCADE,
  kind TEXT NOT NULL, message TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')), cleared_at TEXT);
CREATE UNIQUE INDEX IF NOT EXISTS idx_alert_open ON alerts(COALESCE(shipment_id,''), COALESCE(driver_id,''), kind) WHERE cleared_at IS NULL;
