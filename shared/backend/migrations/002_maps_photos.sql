-- Maps, real GPS, ETA and photo proof.
ALTER TABLE shipments ADD COLUMN pickup_lat REAL;
ALTER TABLE shipments ADD COLUMN pickup_lng REAL;
ALTER TABLE shipments ADD COLUMN dest_lat REAL;
ALTER TABLE shipments ADD COLUMN dest_lng REAL;
ALTER TABLE shipments ADD COLUMN route_distance_m REAL;
ALTER TABLE shipments ADD COLUMN route_duration_s REAL;
ALTER TABLE shipments ADD COLUMN route_geometry TEXT;      -- JSON [[lat,lng],...] planned road route pickup → destination
ALTER TABLE shipments ADD COLUMN picked_up_at TEXT;

-- Each GPS point belongs to the job the driver was doing when it was sent.
ALTER TABLE tracking_snapshots ADD COLUMN shipment_id TEXT REFERENCES shipments(id) ON DELETE SET NULL;
ALTER TABLE tracking_snapshots ADD COLUMN speed_mps REAL;
ALTER TABLE tracking_snapshots ADD COLUMN heading REAL;
CREATE INDEX IF NOT EXISTS idx_track_ship ON tracking_snapshots(shipment_id, recorded_at);

CREATE TABLE IF NOT EXISTS shipment_photos (
  id TEXT PRIMARY KEY, shipment_id TEXT NOT NULL REFERENCES shipments(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('pickup','delivery','issue','other')),
  issue_id TEXT REFERENCES shipment_issues(id) ON DELETE SET NULL,
  file TEXT NOT NULL, mime TEXT NOT NULL, bytes INTEGER NOT NULL,
  lat REAL, lng REAL, note TEXT, uploaded_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE INDEX IF NOT EXISTS idx_photos_ship ON shipment_photos(shipment_id);

-- Address lookups and road routes are cached so the outside map services are called once per address/route.
CREATE TABLE IF NOT EXISTS geo_cache (
  query TEXT PRIMARY KEY, found INTEGER NOT NULL, lat REAL, lng REAL, label TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS route_cache (
  key TEXT PRIMARY KEY, distance_m REAL NOT NULL, duration_s REAL NOT NULL, geometry TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')));
