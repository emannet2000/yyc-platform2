-- Delivery numbers come from a counter, so two apps can never hand out the same YYC number.
CREATE TABLE IF NOT EXISTS counters (name TEXT PRIMARY KEY, n INTEGER NOT NULL);
INSERT OR IGNORE INTO counters(name,n)
  SELECT 'shipment',COALESCE(MAX(CAST(SUBSTR(id,5) AS INTEGER)),1000) FROM shipments WHERE id LIKE 'YYC-%';
ALTER TABLE users ADD COLUMN disabled INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN password_changed_at TEXT;
