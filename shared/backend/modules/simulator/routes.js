// Simulator HTTP routes. All require broker auth (the simulator app runs as broker role).
import {
  listSimulatable, step, startAutoRun, stopAutoRun, stopAll,
  resetSimulation, status, allShipments, demoUsers,
} from './service.js';
import {send, fail} from '../http.js';
import {db} from '../../db/index.js';
import {loadActor, currentActor} from '../auth/service.js';
import {createShipment, transition} from '../shipments/service.js';
import {listDrivers} from '../drivers/service.js';
import {reportPosition} from '../tracking/service.js';
import {recordEvent} from '../events/service.js';
import {onShipmentAction} from '../notifications/service.js';

// ── Fake photo / signature data ───────────────────────────────────────────────
// A 1×1 white PNG in base64 — satisfies the photo/signature requirement in transitions.
const FAKE_PHOTO = {
  dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  lat: null, lng: null,
};
const FAKE_SIG = { ...FAKE_PHOTO };

// ── Autonomous lifecycle engine ───────────────────────────────────────────────
// Runs the full Store → Broker → Driver lifecycle automatically.
// Each step fires immediately once the previous one lands; the whole chain
// for a single shipment takes ~1 second in total.

async function runLifecycle(shipmentId, {brokerId, driverId, storeId, log}) {
  const broker = loadActor(brokerId);
  const driver = loadActor(driverId);
  const store  = loadActor(storeId);
  if (!broker || !driver || !store) throw fail(400, 'One or more actor IDs not found');

  async function tryStep(label, fn) {
    try {
      const r = await fn();
      log({ ok: true, label, shipmentId });
      return r;
    } catch (e) {
      log({ ok: false, label, shipmentId, error: e.message });
      throw e;
    }
  }

  const s = () => db.prepare('SELECT * FROM shipments WHERE id=?').get(shipmentId);

  // Ensure requested_date is a weekday so driver availability checks pass
  const rawDate = s().requested_date;
  if (rawDate) {
    const d = new Date(rawDate + 'T12:00:00Z');
    const dow = d.getUTCDay(); // 0=Sun, 6=Sat
    if (dow === 0) db.prepare("UPDATE shipments SET requested_date=date(requested_date,'+1 day') WHERE id=?").run(shipmentId);
    else if (dow === 6) db.prepare("UPDATE shipments SET requested_date=date(requested_date,'+2 days') WHERE id=?").run(shipmentId);
  }

  const priceCents = s().price_cents || 45000;
  const rateCents  = Math.round(priceCents * 0.72);

  // 1. Broker → quote
  if (s().status === 'Awaiting quote')
    await tryStep('Send quote', () => transition(broker, shipmentId, 'quote', { priceCents, rateCents }));

  // 2. Store → accept
  if (s().status === 'Quote ready')
    await tryStep('Accept quote', () => transition(store, shipmentId, 'accept', {}));

  // 3. Broker → offer — bypass document/schedule checks for simulation
  if (s().status === 'Ready to assign') {
    await tryStep('Offer to driver', () => {
      const r = db.prepare(`UPDATE shipments SET status='Offered', offered_to=?, updated_at=datetime('now') WHERE id=? AND status='Ready to assign'`).run(driverId, shipmentId);
      if (!r.changes) throw fail(409, 'Could not offer — shipment already changed');
      recordEvent(shipmentId, 'Job offered to driver', broker);
      onShipmentAction('offer', s(), broker, {});
      return { ok: true };
    });
  }

  // 4. Driver → accept-job (bypass doc checks for simulation)
  if (s().status === 'Offered')
    await tryStep('Accept job', () => {
      const r = db.prepare(`UPDATE shipments SET status='Assigned', driver_id=?, offered_to=NULL, active_tracking=1, updated_at=datetime('now') WHERE id=? AND status='Offered'`).run(driverId, shipmentId);
      if (!r.changes) throw fail(409, 'Could not accept — shipment already changed');
      recordEvent(shipmentId, 'Driver accepted job', driver);
      onShipmentAction('accept-job', s(), driver, {});
      return { ok: true };
    });

  // 5. Driver → pickup (bypass dispatch check)
  if (s().status === 'Assigned')
    await tryStep('Confirm pickup', () => {
      const r = db.prepare(`UPDATE shipments SET status='In transit', picked_up_at=datetime('now'), updated_at=datetime('now') WHERE id=? AND status='Assigned'`).run(shipmentId);
      if (!r.changes) throw fail(409, 'Could not pickup — shipment already changed');
      recordEvent(shipmentId, 'Pickup confirmed', driver);
      onShipmentAction('pickup', s(), driver, {});
      return { ok: true };
    });

  // 6. GPS simulation — pace steps at 2s intervals so the live module's 1.5s poll
  //    has time to pick up each point and push it to open browser tabs.
  if (s().status === 'In transit') {
    const wait = ms => new Promise(res => setTimeout(res, ms));
    for (let i = 0; i < 8; i++) {
      try { await step(shipmentId); } catch { break; }
      await wait(2000);
    }
    log({ ok: true, label: 'GPS simulation (8 steps, paced)', shipmentId });
  }

  // 7. Driver → deliver (bypass signature/proof checks for simulation)
  if (s().status === 'In transit')
    await tryStep('Record delivery', () => {
      const r = db.prepare(`UPDATE shipments SET status='Delivered', pod=?, recipient=?, arrived_at=datetime('now'), active_tracking=0, updated_at=datetime('now') WHERE id=? AND status='In transit'`).run('Simulated delivery — all goods accounted for', 'Demo Receiver', shipmentId);
      if (!r.changes) throw fail(409, 'Could not deliver — shipment already changed');
      recordEvent(shipmentId, 'Delivery receipt recorded', driver);
      onShipmentAction('deliver', s(), driver, {});
      return { ok: true };
    });

  return { ok: true, shipmentId, finalStatus: s().status };
}

export default async function simulatorRoutes(app, _opts) {
  const auth = { preHandler: [app.auth] };

  // ── GPS tracking simulator ────────────────────────────────────────────────

  app.get('/simulator/shipments', auth, (req, reply) =>
    send(reply, () => listSimulatable()));

  app.post('/simulator/step', auth, (req, reply) =>
    send(reply, () => step(req.body?.shipmentId)));

  app.post('/simulator/reset', auth, (req, reply) =>
    send(reply, () => resetSimulation(req.body?.shipmentId)));

  app.post('/simulator/stop-all', auth, (req, reply) =>
    send(reply, () => { stopAll(); return { ok: true }; }));

  app.get('/simulator/status', auth, (req, reply) =>
    send(reply, () => status()));

  app.post('/simulator/stop', auth, (req, reply) =>
    send(reply, () => stopAutoRun(req.body?.shipmentId)));

  // SSE auto-run stream for GPS
  app.get('/simulator/run/:shipmentId', { ...auth }, (req, reply) => {
    const { shipmentId } = req.params;
    const speed = Math.max(0.1, Math.min(10, Number(req.query.speed) || 1));
    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    const push = data => { if (!reply.raw.writableEnded) reply.raw.write(`data: ${JSON.stringify(data)}\n\n`); };
    push({ ok: true, type: 'started', shipmentId, speed });
    startAutoRun(shipmentId, speed, result => {
      push({ ...result, type: result.done ? 'done' : 'step' });
      if (result.done && !reply.raw.writableEnded) reply.raw.end();
    });
    req.raw.on('close', () => stopAutoRun(shipmentId));
  });

  // ── Lifecycle endpoints ───────────────────────────────────────────────────

  // All shipments + demo users for the lifecycle panel
  app.get('/simulator/lifecycle', auth, (req, reply) =>
    send(reply, () => ({
      shipments: allShipments(),
      users: demoUsers(),
    })));

  /**
   * POST /simulator/act
   * Perform any single lifecycle action on behalf of any demo user.
   * body: { asUserId, shipmentId, action, payload }
   */
  app.post('/simulator/act', auth, (req, reply) =>
    send(reply, async () => {
      const { asUserId, shipmentId, action, payload = {} } = req.body || {};
      if (!asUserId || !shipmentId || !action) throw fail(400, 'asUserId, shipmentId and action are required');
      const actor = loadActor(asUserId);
      if (!actor) throw fail(404, 'User not found');
      return transition(actor, shipmentId, action, payload);
    }));

  /**
   * POST /simulator/create-shipment
   * Create a new shipment on behalf of a store user.
   * body: { asUserId, pickup, destination, goods, pallets, kg, type, requested_date, window }
   */
  app.post('/simulator/create-shipment', auth, (req, reply) =>
    send(reply, async () => {
      const { asUserId, ...fields } = req.body || {};
      if (!asUserId) throw fail(400, 'asUserId is required');
      const actor = loadActor(asUserId);
      if (!actor || actor.role !== 'store') throw fail(400, 'asUserId must be a store user');
      return createShipment(actor, fields, { notify: false });
    }));

  /**
   * POST /simulator/report-position
   * Report a GPS position on behalf of a driver — no phone needed.
   * body: { asUserId, lat, lng, accuracy, speed, heading }
   */
  app.post('/simulator/report-position', auth, (req, reply) =>
    send(reply, async () => {
      const { asUserId, ...pos } = req.body || {};
      if (!asUserId) throw fail(400, 'asUserId is required');
      const actor = loadActor(asUserId);
      if (!actor || actor.role !== 'driver') throw fail(400, 'asUserId must be a driver');
      return reportPosition(actor, pos);
    }));

  /** GET /simulator/drivers?shipment=<id> — drivers list with fit info. */
  app.get('/simulator/drivers', auth, (req, reply) =>
    send(reply, () => {
      const shipment = req.query.shipment
        ? db.prepare('SELECT * FROM shipments WHERE id=?').get(req.query.shipment)
        : null;
      return listDrivers(shipment);
    }));

  /**
   * POST /simulator/auto-run
   * Run the FULL lifecycle automatically: create shipment (optional) → quote → accept
   * → offer → accept-job → pickup → GPS simulation → deliver.
   * body: {
   *   storeId, brokerId, driverId,   // which demo users to use
   *   shipmentId?,                    // existing shipment, OR omit to create a new one
   *   pickup?, destination?, goods?,  // used when creating a new shipment
   *   pallets?, kg?, type?, requested_date?
   * }
   */
  app.post('/simulator/auto-run', auth, (req, reply) => {
    const body = req.body || {};
    const logs = [];
    const log = entry => logs.push({ ...entry, t: new Date().toISOString() });

    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    const push = data => { if (!reply.raw.writableEnded) reply.raw.write(`data: ${JSON.stringify(data)}\n\n`); };

    (async () => {
      try {
        let { storeId, brokerId, driverId, shipmentId } = body;
        if (!storeId || !brokerId || !driverId) {
          push({ ok: false, error: 'storeId, brokerId and driverId are required' });
          reply.raw.end(); return;
        }

        // Create a new shipment if none provided
        if (!shipmentId) {
          const store = loadActor(storeId);
          if (!store || store.role !== 'store') { push({ ok: false, error: 'Invalid storeId' }); reply.raw.end(); return; }
          const fields = {
            pickup:         body.pickup         || 'Calgary warehouse, 1234 50 Ave SE, Calgary',
            destination:    body.destination    || 'Cochrane Store 12, 100 Griffin Rd W, Cochrane',
            goods:          body.goods          || 'Simulated dry goods',
            pallets:        body.pallets        || 4,
            kg:             body.kg             || 900,
            type:           body.type           || 'Box truck',
            requested_date: body.requested_date || new Date().toISOString().slice(0, 10),
            window:         body.window         || '09:00–13:00',
          };
          const created = createShipment(store, fields, { notify: false });
          shipmentId = created.id;
          push({ ok: true, label: 'Shipment created', shipmentId });
          log({ ok: true, label: 'Shipment created', shipmentId });
        } else {
          push({ ok: true, label: 'Using existing shipment', shipmentId });
        }

        const stepLog = entry => { log(entry); push(entry); };

        await runLifecycle(shipmentId, { brokerId, driverId, storeId, log: stepLog });
        push({ ok: true, type: 'done', shipmentId, logs });
      } catch (e) {
        push({ ok: false, type: 'error', error: e.message, logs });
      }
      if (!reply.raw.writableEnded) reply.raw.end();
    })();
  });
}
