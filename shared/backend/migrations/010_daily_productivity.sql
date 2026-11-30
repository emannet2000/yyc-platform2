CREATE TABLE booking_imports (
 id TEXT PRIMARY KEY,store_id TEXT NOT NULL REFERENCES stores(id),user_id TEXT NOT NULL REFERENCES users(id),
 fingerprint TEXT NOT NULL,shipment_ids TEXT NOT NULL,created_at TEXT NOT NULL DEFAULT(datetime('now')),
 UNIQUE(store_id,fingerprint));
CREATE TABLE followups (
 id TEXT PRIMARY KEY,title TEXT NOT NULL,note TEXT NOT NULL DEFAULT '',shipment_id TEXT REFERENCES shipments(id),
 assigned_to TEXT NOT NULL REFERENCES users(id),due_at TEXT NOT NULL,priority TEXT NOT NULL CHECK(priority IN ('normal','urgent')),
 status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','done')),version INTEGER NOT NULL DEFAULT 1,
 created_by TEXT NOT NULL REFERENCES users(id),updated_at TEXT NOT NULL DEFAULT(datetime('now')),completed_at TEXT,
 reminded_version INTEGER NOT NULL DEFAULT 0);
CREATE INDEX idx_followup_due ON followups(status,due_at);
CREATE TABLE followup_history (
 id TEXT PRIMARY KEY,followup_id TEXT NOT NULL REFERENCES followups(id),actor_id TEXT NOT NULL REFERENCES users(id),
 text TEXT NOT NULL,created_at TEXT NOT NULL DEFAULT(datetime('now')));
CREATE TABLE shipment_checkins (
 id TEXT PRIMARY KEY,shipment_id TEXT NOT NULL REFERENCES shipments(id),place_key TEXT NOT NULL,
 driver_id TEXT NOT NULL REFERENCES drivers(id),arrived_at TEXT NOT NULL,departed_at TEXT,lat REAL,lng REAL,
 recorded_at TEXT NOT NULL DEFAULT(datetime('now')));
CREATE UNIQUE INDEX idx_open_checkin ON shipment_checkins(shipment_id,driver_id) WHERE departed_at IS NULL;
CREATE TABLE saved_delivery_views (
 id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),name TEXT NOT NULL,filters TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT(datetime('now')),UNIQUE(user_id,name));
CREATE INDEX idx_checkins_shipment ON shipment_checkins(shipment_id,arrived_at);
CREATE INDEX idx_followup_history_task ON followup_history(followup_id,created_at);
