-- The person receiving the goods (no account): told by text/email when the truck leaves, runs late, or is close.
ALTER TABLE shipments ADD COLUMN receiver_name TEXT;
ALTER TABLE shipments ADD COLUMN receiver_phone TEXT;
ALTER TABLE shipments ADD COLUMN receiver_email TEXT;
-- Each message to a receiver, once per delivery, kind and channel.
CREATE TABLE IF NOT EXISTS receiver_notices (
  id TEXT PRIMARY KEY, shipment_id TEXT NOT NULL REFERENCES shipments(id) ON DELETE CASCADE,
  kind TEXT NOT NULL, channel TEXT NOT NULL CHECK (channel IN ('sms','email')), sent_to TEXT NOT NULL,
  status TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (shipment_id, kind, channel));

-- Weekly driver pay statements: one row per week once they have been sent.
CREATE TABLE IF NOT EXISTS statement_runs (
  week TEXT PRIMARY KEY, drivers INTEGER NOT NULL DEFAULT 0, sent_at TEXT NOT NULL DEFAULT (datetime('now')));
