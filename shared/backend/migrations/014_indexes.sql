-- Performance indexes for common query patterns
CREATE INDEX IF NOT EXISTS idx_users_email_role ON users(lower(email), role);
CREATE INDEX IF NOT EXISTS idx_account_tokens_hash ON account_tokens(hash, expires_at);
CREATE INDEX IF NOT EXISTS idx_shipments_status_date ON shipments(status, requested_date);
CREATE INDEX IF NOT EXISTS idx_money_entries_invoice ON money_entries(invoice_id, kind);
CREATE INDEX IF NOT EXISTS idx_checkout_sessions_expires ON checkout_sessions(expires_at, status);

-- Persistent audit log for failed login attempts (brute-force detection survives restarts)
CREATE TABLE IF NOT EXISTS auth_failed_logins(
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL,
  ip TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_auth_failed_logins ON auth_failed_logins(email, created_at);

-- AI triage columns on issues (auto-populated on creation)
ALTER TABLE shipment_issues ADD COLUMN ai_priority TEXT;
ALTER TABLE shipment_issues ADD COLUMN ai_suggestion TEXT;
ALTER TABLE shipment_issues ADD COLUMN ai_credit_hint INTEGER;

-- Audit log for every autonomous AI action (approval queue / override trail)
CREATE TABLE IF NOT EXISTS ai_actions(
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  subject_id TEXT,
  summary TEXT NOT NULL,
  detail TEXT,
  status TEXT NOT NULL DEFAULT 'done',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
