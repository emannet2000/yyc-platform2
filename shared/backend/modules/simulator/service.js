// Simulator service: manage per-shipment auto-run loops and multi-driver simulation state.
import {nanoid} from 'nanoid';
import {db} from '../../db/index.js';
import {fail} from '../http.js';
import {simulateMove,LIVE_STATUSES} from '../tracking/service.js';

// Per-shipment auto-run state: { timer, speed, done }
const running = new Map();

/** List all shipments eligible for simulation (Assigned or In transit, with a driver). */
export function listSimulatable() {
  const rows = db.prepare(`
    SELECT s.id, s.status, s.pickup, s.destination, s.goods, s.pallets, s.kg,
           u.name AS driver_name, d.plate, d.truck,
           s.pickup_lat, s.pickup_lng, s.dest_lat, s.dest_lng,
           (SELECT COUNT(*) FROM tracking_snapshots ts WHERE ts.shipment_id=s.id) AS point_count
    FROM shipments s
    JOIN users u ON u.id = s.driver_id
    JOIN drivers d ON d.id = s.driver_id
    WHERE s.driver_id IS NOT NULL AND s.status IN ('Assigned','In transit','Returning')
    ORDER BY s.updated_at DESC
  `).all();
  return rows.map(s => ({
    ...s,
    running: running.has(s.id),
    speed: running.get(s.id)?.speed ?? 1,
  }));
}

/** Advance one step and return result. Used by both manual and auto-run. */
export async function step(shipmentId) {
  return await simulateMove(shipmentId);
}

/**
 * Start auto-run for a shipment.
 * speed: steps per second (0.5–10)
 * onStep: callback(result) fired after each step — used to push SSE events
 */
export function startAutoRun(shipmentId, speed = 1, onStep) {
  if (running.has(shipmentId)) stopAutoRun(shipmentId);
  const intervalMs = Math.round(1000 / Math.max(0.1, Math.min(10, speed)));
  const state = { speed, timer: null, done: false };
  running.set(shipmentId, state);

  async function tick() {
    if (state.done || !running.has(shipmentId)) return;
    let result;
    try { result = await step(shipmentId); }
    catch {
      stopAutoRun(shipmentId);
      onStep?.({ ok: false, done: true, error: 'Shipment no longer simulatable' });
      return;
    }
    if (onStep) onStep({ ...result, autoRun: true });
    if (result.step >= result.of) {
      stopAutoRun(shipmentId);
      onStep?.({ ...result, autoRun: true, done: true });
    }
  }

  state.timer = setInterval(tick, intervalMs);
  return { ok: true, started: true, shipmentId, speed, intervalMs };
}

export function stopAutoRun(shipmentId) {
  const state = running.get(shipmentId);
  if (!state) return { ok: true, stopped: false };
  clearInterval(state.timer);
  state.done = true;
  running.delete(shipmentId);
  return { ok: true, stopped: true, shipmentId };
}

export function stopAll() {
  for (const id of running.keys()) stopAutoRun(id);
  return { ok: true };
}

export function runningIds() {
  return [...running.keys()];
}

/** Reset all simulated tracking points for a shipment (clean slate to re-run). */
export function resetSimulation(shipmentId) {
  stopAutoRun(shipmentId);
  const info = db.prepare('SELECT id FROM shipments WHERE id=?').get(shipmentId);
  if (!info) throw fail(404, 'Shipment not found');
  const deleted = db.prepare('DELETE FROM tracking_snapshots WHERE shipment_id=? AND simulated=1').run(shipmentId);
  return { ok: true, deleted: deleted.changes };
}

export function status() {
  return { running: runningIds() };
}

// ── Lifecycle helpers ─────────────────────────────────────────────────────────

/** All shipments visible to a given role (for lifecycle panel). */
export function allShipments() {
  return db.prepare(`
    SELECT s.id, s.status, s.pickup, s.destination, s.goods, s.pallets, s.kg,
           s.type, s.price_cents, s.rate_cents, s.requested_date, s.window,
           s.driver_id, s.offered_to, s.store_id, s.updated_at, s.created_at,
           u.name AS store_name,
           du.name AS driver_name, d.plate
    FROM shipments s
    JOIN users u ON u.id = s.store_id
    LEFT JOIN users du ON du.id = s.driver_id
    LEFT JOIN drivers d ON d.id = s.driver_id
    ORDER BY s.updated_at DESC
    LIMIT 100
  `).all().map(s => ({
    ...s,
    price: s.price_cents != null ? s.price_cents / 100 : null,
    rate:  s.rate_cents  != null ? s.rate_cents  / 100 : null,
  }));
}

/** All demo/seed users by role. */
export function demoUsers() {
  return db.prepare(`
    SELECT u.id, u.role, u.email, u.name,
           d.truck, d.plate, d.type, d.kg, d.pallets, d.approved
    FROM users u
    LEFT JOIN drivers d ON d.id = u.id
    WHERE u.email LIKE '%@example.com'
    ORDER BY u.role, u.name
  `).all();
}
