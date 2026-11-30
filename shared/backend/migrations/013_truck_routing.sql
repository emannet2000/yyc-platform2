-- Truck dimensions stored on the fleet profile, used for Valhalla truck-aware routing.
-- All nullable — a driver who hasn't set dimensions gets generic car routing.
ALTER TABLE fleet_profiles ADD COLUMN height_m REAL;
ALTER TABLE fleet_profiles ADD COLUMN length_m REAL;
ALTER TABLE fleet_profiles ADD COLUMN width_m REAL;
ALTER TABLE fleet_profiles ADD COLUMN weight_t REAL;
ALTER TABLE fleet_profiles ADD COLUMN axle_load_t REAL;
