ALTER TABLE shipments ADD COLUMN cancel_requested TEXT;
ALTER TABLE shipments ADD COLUMN release_requested TEXT;
ALTER TABLE shipments ADD COLUMN proof_mode TEXT;
ALTER TABLE shipments ADD COLUMN proof_reason TEXT;
ALTER TABLE shipments ADD COLUMN proof_approved_by TEXT REFERENCES users(id);
ALTER TABLE shipments ADD COLUMN active_tracking INTEGER NOT NULL DEFAULT 0;
ALTER TABLE booking_templates ADD COLUMN repeat_started_on TEXT;
UPDATE booking_templates SET repeat_started_on=date('now');
CREATE TABLE repeat_booking_runs (
 template_id TEXT NOT NULL REFERENCES booking_templates(id) ON DELETE CASCADE,
 service_date TEXT NOT NULL, shipment_id TEXT REFERENCES shipments(id), error TEXT,
 PRIMARY KEY(template_id,service_date));
ALTER TABLE receiver_notices ADD COLUMN subject TEXT;
ALTER TABLE receiver_notices ADD COLUMN body TEXT;
ALTER TABLE receiver_notices ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE receiver_notices ADD COLUMN next_attempt_at TEXT;
ALTER TABLE receiver_notices ADD COLUMN lease_until TEXT;
CREATE TABLE money_entries (
 id TEXT PRIMARY KEY, invoice_id TEXT REFERENCES invoices(id), payout_id TEXT REFERENCES payouts(id),
 kind TEXT NOT NULL CHECK(kind IN ('payment','refund','credit','reversal','payout-reversal')),
 amount_cents INTEGER NOT NULL CHECK(amount_cents>0), method TEXT, ref TEXT, reason TEXT NOT NULL,
 reverses_id TEXT UNIQUE REFERENCES money_entries(id), recorded_by TEXT REFERENCES users(id),
 created_at TEXT NOT NULL DEFAULT(datetime('now')));
-- Preserve payments recorded before the ledger was introduced.
INSERT INTO money_entries(id,invoice_id,kind,amount_cents,method,ref,reason,recorded_by,created_at)
 SELECT lower(hex(randomblob(12))),id,'payment',total_cents,paid_method,paid_ref,'Migrated payment',recorded_by,paid_at
 FROM invoices WHERE status='paid' AND total_cents>0;
ALTER TABLE payouts ADD COLUMN voided_at TEXT;
