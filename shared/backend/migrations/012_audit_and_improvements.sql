-- Audit log: who changed what on accounts and sensitive settings.
-- Shipment-level history is in shipment_events; this covers user/account actions.
CREATE TABLE account_audit_log (
  id TEXT PRIMARY KEY,
  actor_id TEXT REFERENCES users(id),
  actor_name TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  target_id TEXT,
  target_name TEXT,
  action TEXT NOT NULL,
  detail TEXT,
  ip TEXT,
  created_at TEXT NOT NULL DEFAULT(datetime('now'))
);
CREATE INDEX idx_audit_created ON account_audit_log(created_at DESC);
CREATE INDEX idx_audit_target ON account_audit_log(target_id,created_at DESC);

-- Error alerts: track 500s so brokers can be notified of repeated failures.
CREATE TABLE error_alerts (
  id TEXT PRIMARY KEY,
  route TEXT NOT NULL,
  message TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 1,
  first_at TEXT NOT NULL DEFAULT(datetime('now')),
  last_at TEXT NOT NULL DEFAULT(datetime('now')),
  notified_at TEXT,
  resolved INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX idx_error_alerts_route_msg ON error_alerts(route, message);
