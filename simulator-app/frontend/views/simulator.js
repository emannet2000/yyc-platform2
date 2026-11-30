// Simulator dashboard: GPS tracking + full lifecycle (Store/Broker/Driver) + auto-run
import {req} from '/shared/js/api/client.js';
import {mapBox} from '/shared/js/ui/map.js';
import {E} from '/shared/js/ui/badge.js';
import {toast} from '/shared/js/ui/toast.js';

// ── State ─────────────────────────────────────────────────────────────────────
const S = {
  // GPS tracking
  trackShipments: [],
  selected: null,
  running: new Set(),
  progress: {},
  eventSources: {},
  speeds: {},
  trackLogEl: null,

  // Lifecycle
  shipments: [],
  users: [],
  activeTab: 'autorun',    // 'autorun' | 'store' | 'broker' | 'driver' | 'gps'
  lifecycleLogEl: null,
  autoRunning: false,
};

// ── Helpers ───────────────────────────────────────────────────────────────────
const $ = id => document.getElementById(id);
const money = n => n == null ? '—' : '$' + Number(n).toFixed(2);
const pct = (a, b) => b > 0 ? Math.round((a / b) * 100) : 0;

function logTrack(msg, type = 'info') {
  if (!S.trackLogEl) return;
  const el = document.createElement('div');
  el.className = `entry ${type}`;
  el.textContent = `[${new Date().toLocaleTimeString('en-CA',{hour12:false})}] ${msg}`;
  S.trackLogEl.prepend(el);
  while (S.trackLogEl.children.length > 80) S.trackLogEl.lastChild.remove();
}

function logLife(msg, type = 'info') {
  if (!S.lifecycleLogEl) return;
  const el = document.createElement('div');
  el.className = `entry ${type}`;
  el.textContent = `[${new Date().toLocaleTimeString('en-CA',{hour12:false})}] ${msg}`;
  S.lifecycleLogEl.prepend(el);
  while (S.lifecycleLogEl.children.length > 120) S.lifecycleLogEl.lastChild.remove();
}

function statusColor(st) {
  const map = { Delivered:'#1d6b3f', Cancelled:'#b14932', 'In transit':'#1d3f68',
    Assigned:'#397156', Returned:'#8b6914', Offered:'#456a9b', 'Awaiting quote':'#758296',
    'Quote ready':'#8b6914', 'Ready to assign':'#397156', 'Delivery failed':'#b14932' };
  return map[st] || '#758296';
}

function statusBadge(st) {
  return `<span style="font-size:11px;padding:2px 7px;border-radius:10px;background:#edf0f5;color:${statusColor(st)};white-space:nowrap">${E(st)}</span>`;
}

function usersByRole(role) { return S.users.filter(u => u.role === role); }

function userSelect(role, name, label) {
  const opts = usersByRole(role).map(u =>
    `<option value="${E(u.id)}">${E(u.name)} · ${E(u.email)}</option>`).join('');
  return `<div class="sim-field"><label>${label}</label><select name="${name}">${opts || '<option value="">No ${role} accounts</option>'}</select></div>`;
}

// ── GPS tracking ──────────────────────────────────────────────────────────────

async function loadTrackShipments() {
  try {
    S.trackShipments = await req('/simulator/shipments');
    renderTrackList();
  } catch (e) { logTrack('Could not load shipments: ' + e.message, 'err'); }
}

async function doStep(id) {
  try {
    const r = await req('/simulator/step', { method: 'POST', body: { shipmentId: id } });
    S.progress[id] = { step: r.step, of: r.of };
    logTrack(`${id} · step ${r.step}/${r.of}`, 'ok');
    renderTrackRow(id);
  } catch (e) { logTrack(`${id} · step failed: ${e.message}`, 'err'); }
}

async function doReset(id) {
  try {
    const r = await req('/simulator/reset', { method: 'POST', body: { shipmentId: id } });
    delete S.progress[id];
    logTrack(`${id} · reset (${r.deleted} points removed)`, 'info');
    renderTrackRow(id);
  } catch (e) { logTrack(`${id} · reset failed: ${e.message}`, 'err'); }
}

function startRun(id) {
  if (S.running.has(id)) return;
  const speed = S.speeds[id] || 1;
  const es = new EventSource(`/api/simulator/run/${encodeURIComponent(id)}?speed=${speed}`);
  S.eventSources[id] = es;
  S.running.add(id);
  renderTrackRow(id);
  logTrack(`${id} · auto-run started (${speed}×)`, 'info');
  es.onmessage = e => {
    const d = JSON.parse(e.data);
    if (d.type === 'step' || d.type === 'done') {
      S.progress[id] = { step: d.step, of: d.of };
      renderTrackRow(id);
      if (d.type === 'done') { logTrack(`${id} · complete`, 'ok'); cleanupRun(id); }
    }
  };
  es.onerror = () => { if (S.running.has(id)) { logTrack(`${id} · stream error`, 'err'); cleanupRun(id); } };
}

function stopRun(id) {
  req('/simulator/stop', { method: 'POST', body: { shipmentId: id } }).catch(() => {});
  cleanupRun(id);
  logTrack(`${id} · stopped`, 'info');
}

function cleanupRun(id) {
  S.eventSources[id]?.close(); delete S.eventSources[id];
  S.running.delete(id); renderTrackRow(id);
}

function selectShipment(id) {
  const changed = S.selected !== id;
  S.selected = id;
  if (changed) {
    const panel = $('sim-map-area');
    if (panel) panel.innerHTML = mapBox({ shipment: id, height: 380 });
  }
  document.querySelectorAll('.sim-track-row[data-id]').forEach(el => {
    el.style.background = el.dataset.id === id ? '#e8f0fa' : '';
  });
}

function speedLabel(s) {
  if (s <= 0.5) return 'Slow'; if (s <= 1) return 'Normal';
  if (s <= 2) return 'Fast'; if (s <= 5) return 'Turbo'; return 'Max';
}

function renderTrackRow(id) {
  const el = document.querySelector(`.sim-track-row[data-id="${id}"]`);
  if (!el) return;
  const s = S.trackShipments.find(x => x.id === id);
  if (!s) return;
  const p = S.progress[id];
  const isRunning = S.running.has(id);
  const speed = S.speeds[id] || 1;
  const prog = p ? pct(p.step, p.of) : 0;

  el.innerHTML = `
    <div style="flex:1;min-width:0;cursor:pointer" onclick="window.__simSelect('${id}')">
      <b>${E(id)}</b> ${statusBadge(s.status)}
      <small style="display:block;color:var(--muted)">${E(s.driver_name)} · ${E(s.plate)}</small>
      <small style="display:block;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${E(s.pickup)} → ${E(s.destination)}</small>
      ${p ? `<div class="progress-bar"><div class="fill" style="width:${prog}%"></div></div>
             <small style="color:var(--muted)">${p.step}/${p.of} (${prog}%)</small>` : ''}
    </div>
    <div>
      ${isRunning ? `<span class="sim-badge running">● Running</span>` : p && p.step >= p.of && p.of > 0 ? `<span class="sim-badge done">✓ Done</span>` : `<span class="sim-badge idle">Idle</span>`}
      <div class="sim-controls">
        ${!isRunning
          ? `<button onclick="window.__simStep('${id}')">Step</button>
             <button class="primary" onclick="window.__simStart('${id}')">▶ Run</button>`
          : `<button class="danger" onclick="window.__simStop('${id}')">■ Stop</button>`}
        <button onclick="window.__simReset('${id}')" ${isRunning ? 'disabled' : ''}>Reset</button>
      </div>
      <div class="sim-speed">
        Speed: <input type="range" min="0.5" max="5" step="0.5" value="${speed}"
          oninput="window.__simSpeed('${id}',this.value)">
        <span id="sim-spd-${id}">${speedLabel(speed)} (${speed}×)</span>
      </div>
    </div>`;
}

function renderTrackList() {
  const el = $('sim-track-list');
  if (!el) return;
  if (!S.trackShipments.length) {
    el.innerHTML = '<div class="sim-empty">No active deliveries to simulate GPS for.<br><small>Assign a driver to a shipment first, or use Auto-run below.</small></div>';
    return;
  }
  el.innerHTML = S.trackShipments.map(s => `<div class="sim-track-row" data-id="${s.id}"></div>`).join('');
  S.trackShipments.forEach(s => renderTrackRow(s.id));
  if (S.selected && S.trackShipments.find(x => x.id === S.selected)) selectShipment(S.selected);
  else if (S.trackShipments.length) selectShipment(S.trackShipments[0].id);
}

// ── Lifecycle ──────────────────────────────────────────────────────────────────

async function loadLifecycle() {
  try {
    const r = await req('/simulator/lifecycle');
    S.shipments = r.shipments || [];
    S.users = r.users || [];
    renderLifecyclePanel();
  } catch (e) { logLife('Could not load lifecycle data: ' + e.message, 'err'); }
}

function renderShipmentTable() {
  if (!S.shipments.length) return '<p class="muted">No shipments yet.</p>';
  return `<table class="sim-table">
    <thead><tr><th>ID</th><th>Status</th><th>Store</th><th>Driver</th><th>Route</th><th>Price</th></tr></thead>
    <tbody>${S.shipments.slice(0, 20).map(s => `
      <tr>
        <td><b>${E(s.id)}</b></td>
        <td>${statusBadge(s.status)}</td>
        <td style="font-size:12px">${E(s.store_name||'')}</td>
        <td style="font-size:12px">${E(s.driver_name||'—')}</td>
        <td style="font-size:12px;max-width:200px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${E(s.pickup)} → ${E(s.destination)}</td>
        <td style="font-size:12px">${money(s.price)}</td>
      </tr>`).join('')}
    </tbody>
  </table>`;
}

function renderAutoRunPanel() {
  const stores  = usersByRole('store');
  const brokers = usersByRole('broker');
  const drivers = usersByRole('driver');

  return `<div class="sim-card">
    <h3>Auto-run — full lifecycle</h3>
    <p style="color:var(--muted);font-size:12px;margin-bottom:12px">
      Runs the entire journey automatically: Store creates request → Broker quotes &amp; dispatches →
      Driver accepts, picks up, drives, delivers. Everything is real data in the DB.
    </p>
    <form id="sim-autorun-form" onsubmit="window.__simAutoRun(event)">
      <div class="sim-field-row">
        ${userSelect('store',  'storeId',  'Store (creates the request)')}
        ${userSelect('broker', 'brokerId', 'Broker (quotes &amp; dispatches)')}
        ${userSelect('driver', 'driverId', 'Driver (accepts &amp; delivers)')}
      </div>
      <div class="sim-field-row">
        <div class="sim-field"><label>Pickup address</label>
          <input name="pickup" value="Calgary warehouse, 1234 50 Ave SE, Calgary"></div>
        <div class="sim-field"><label>Destination</label>
          <input name="destination" value="Cochrane Store 12, 100 Griffin Rd W, Cochrane"></div>
        <div class="sim-field"><label>Goods description</label>
          <input name="goods" value="Simulated dry goods"></div>
      </div>
      <div class="sim-field-row">
        <div class="sim-field"><label>Pallets</label><input name="pallets" type="number" value="4" min="1"></div>
        <div class="sim-field"><label>Weight (kg)</label><input name="kg" type="number" value="900" min="1"></div>
        <div class="sim-field"><label>Truck type</label>
          <select name="type"><option>Box truck</option><option>Flatbed</option><option>Refrigerated</option></select></div>
        <div class="sim-field"><label>Or use existing shipment ID</label>
          <input name="shipmentId" placeholder="YYC-1041 (optional)"></div>
      </div>
      <button class="btn" type="submit" ${S.autoRunning ? 'disabled' : ''}>${S.autoRunning ? '⏳ Running…' : '▶ Run full lifecycle'}</button>
    </form>
    <div class="sim-log" id="sim-autorun-log" style="margin-top:12px"></div>
  </div>`;
}

function renderStorePanel() {
  const stores = usersByRole('store');
  return `<div class="sim-card">
    <h3>Store — create a delivery request</h3>
    <form onsubmit="window.__simCreateShipment(event)">
      ${userSelect('store', 'storeId', 'Acting as store')}
      <div class="sim-field-row">
        <div class="sim-field"><label>Pickup</label><input name="pickup" value="Calgary warehouse, 1234 50 Ave SE, Calgary" required></div>
        <div class="sim-field"><label>Destination</label><input name="destination" value="Airdrie Store 04, 400 Main St, Airdrie" required></div>
      </div>
      <div class="sim-field-row">
        <div class="sim-field"><label>Goods</label><input name="goods" value="Packaged household supplies" required></div>
        <div class="sim-field"><label>Pallets</label><input name="pallets" type="number" value="4" min="1" required></div>
        <div class="sim-field"><label>Weight (kg)</label><input name="kg" type="number" value="900" min="1" required></div>
        <div class="sim-field"><label>Truck type</label>
          <select name="type"><option>Box truck</option><option>Flatbed</option><option>Refrigerated</option></select></div>
      </div>
      <div class="sim-field-row">
        <div class="sim-field"><label>Service date</label><input name="requested_date" type="date" value="${new Date().toISOString().slice(0,10)}"></div>
        <div class="sim-field"><label>Window</label><input name="window" value="09:00–13:00"></div>
      </div>
      <button class="btn small">Create request →</button>
    </form>
    <hr class="sim-hr">
    <h3>Store — accept or cancel a quote</h3>
    <form onsubmit="window.__simAct(event)">
      ${userSelect('store', 'storeId', 'Acting as store')}
      <div class="sim-field-row">
        <div class="sim-field"><label>Shipment ID</label><input name="shipmentId" placeholder="YYC-1041" required></div>
        <div class="sim-field"><label>Action</label>
          <select name="action">
            <option value="accept">Accept quote</option>
            <option value="cancel">Cancel request</option>
            <option value="request-cancel">Request cancellation</option>
          </select>
        </div>
      </div>
      <button class="btn small">Perform →</button>
    </form>
  </div>`;
}

function renderBrokerPanel() {
  return `<div class="sim-card">
    <h3>Broker — quote</h3>
    <form onsubmit="window.__simAct(event)">
      ${userSelect('broker', 'brokerId', 'Acting as broker')}
      <div class="sim-field-row">
        <div class="sim-field"><label>Shipment ID</label><input name="shipmentId" placeholder="YYC-1041" required></div>
        <div class="sim-field"><label>Action</label>
          <select name="action"><option value="quote">Send quote</option><option value="requote">Revise quote</option></select></div>
        <div class="sim-field"><label>Customer price (CAD)</label><input name="priceCents" type="number" step="0.01" placeholder="450" required></div>
        <div class="sim-field"><label>Driver rate (CAD)</label><input name="rateCents" type="number" step="0.01" placeholder="320" required></div>
      </div>
      <button class="btn small">Send →</button>
    </form>
    <hr class="sim-hr">
    <h3>Broker — offer to driver</h3>
    <form id="sim-offer-form" onsubmit="window.__simOffer(event)">
      ${userSelect('broker', 'brokerId', 'Acting as broker')}
      <div class="sim-field-row">
        <div class="sim-field"><label>Shipment ID</label><input name="shipmentId" placeholder="YYC-1041" required
          oninput="window.__simLoadDrivers(this.value)"></div>
        <div class="sim-field"><label>Driver</label>
          <select name="driverId" id="sim-driver-select"><option value="">Enter shipment ID first</option></select></div>
      </div>
      <button class="btn small">Offer →</button>
    </form>
    <hr class="sim-hr">
    <h3>Broker — recovery actions</h3>
    <form onsubmit="window.__simAct(event)">
      ${userSelect('broker', 'brokerId', 'Acting as broker')}
      <div class="sim-field-row">
        <div class="sim-field"><label>Shipment ID</label><input name="shipmentId" placeholder="YYC-1041" required></div>
        <div class="sim-field"><label>Action</label>
          <select name="action">
            <option value="withdraw">Withdraw offer</option>
            <option value="release">Release driver</option>
            <option value="approve-cancel">Cancel shipment</option>
            <option value="reject-request">Decline pending request</option>
            <option value="retry-delivery">Arrange retry</option>
            <option value="return">Return to pickup</option>
            <option value="reroute">Reroute</option>
          </select>
        </div>
        <div class="sim-field"><label>Reason</label><input name="reason" placeholder="Reason (required for some actions)"></div>
      </div>
      <button class="btn small">Perform →</button>
    </form>
  </div>`;
}

function renderDriverPanel() {
  return `<div class="sim-card">
    <h3>Driver — accept, pickup, deliver</h3>
    <form onsubmit="window.__simAct(event)">
      ${userSelect('driver', 'driverId', 'Acting as driver')}
      <div class="sim-field-row">
        <div class="sim-field"><label>Shipment ID</label><input name="shipmentId" placeholder="YYC-1041" required></div>
        <div class="sim-field"><label>Action</label>
          <select name="action">
            <option value="accept-job">Accept job</option>
            <option value="decline">Decline offer</option>
            <option value="pickup">Confirm pickup (fake photo)</option>
            <option value="deliver">Record delivery (fake proof)</option>
            <option value="request-release">Request release</option>
            <option value="fail-delivery">Record failed attempt</option>
            <option value="confirm-return">Confirm return</option>
          </select>
        </div>
      </div>
      <div class="sim-field-row">
        <div class="sim-field"><label>Recipient (for deliver)</label><input name="recipient" placeholder="Demo Receiver"></div>
        <div class="sim-field"><label>POD note (for deliver)</label><input name="pod" placeholder="All goods accounted for"></div>
      </div>
      <button class="btn small">Perform →</button>
    </form>
  </div>`;
}

function renderLifecyclePanel() {
  const tabs = [
    { id: 'autorun', label: '▶ Auto-run' },
    { id: 'store',   label: 'Store' },
    { id: 'broker',  label: 'Broker' },
    { id: 'driver',  label: 'Driver' },
  ];

  const tabBar = `<div class="sim-tabs">${tabs.map(t =>
    `<button class="sim-tab${S.activeTab === t.id ? ' active' : ''}" onclick="window.__simTab('${t.id}')">${t.label}</button>`
  ).join('')}</div>`;

  let panel = '';
  if (S.activeTab === 'autorun') panel = renderAutoRunPanel();
  else if (S.activeTab === 'store')   panel = renderStorePanel();
  else if (S.activeTab === 'broker')  panel = renderBrokerPanel();
  else if (S.activeTab === 'driver')  panel = renderDriverPanel();

  const lcEl = $('sim-lifecycle-panel');
  if (!lcEl) return;
  lcEl.innerHTML = `
    ${tabBar}
    <div style="margin-top:12px">${panel}</div>
    <div class="sim-card" style="margin-top:12px">
      <h3>Log</h3>
      <div class="sim-log" id="sim-lifecycle-log"></div>
    </div>
    <div class="sim-card" style="margin-top:12px">
      <div class="row between" style="margin-bottom:8px">
        <h3 style="margin:0">Shipments</h3>
        <button class="btn small light" onclick="window.__simRefreshLifecycle()">↻ Refresh</button>
      </div>
      ${renderShipmentTable()}
    </div>`;

  S.lifecycleLogEl = $('sim-lifecycle-log');
  S.autoRunLogEl = $('sim-autorun-log');
}

// ── Action handlers ───────────────────────────────────────────────────────────

async function simAct(form, extraPayload = {}) {
  const data = Object.fromEntries(new FormData(form));
  // Determine asUserId from whichever role select is present
  const asUserId = data.storeId || data.brokerId || data.driverId;
  const { shipmentId, action, ...rest } = data;
  if (!asUserId || !shipmentId || !action) { toast('Fill in all required fields'); return; }

  // Build payload: convert price/rate to cents if needed
  const payload = { ...rest, ...extraPayload };
  if (payload.priceCents) payload.priceCents = Math.round(Number(payload.priceCents) * 100);
  if (payload.rateCents)  payload.rateCents  = Math.round(Number(payload.rateCents)  * 100);

  // Inject fake photo/signature for pickup/deliver
  if (action === 'pickup')  payload.photo = FAKE_PHOTO;
  if (action === 'deliver') { payload.photo = FAKE_PHOTO; payload.signature = FAKE_SIG; payload.recipient ||= 'Demo Receiver'; payload.pod ||= 'Simulated delivery'; }

  try {
    const r = await req('/simulator/act', { method: 'POST', body: { asUserId, shipmentId, action, payload } });
    logLife(`${action} on ${shipmentId} → ${r.status}`, 'ok');
    toast(`${action} → ${r.status}`);
    await loadLifecycle();
    await loadTrackShipments();
  } catch (e) {
    logLife(`${action} on ${shipmentId} failed: ${e.message}`, 'err');
    toast(e.message);
  }
}

const FAKE_PHOTO = { dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', lat: null, lng: null };
const FAKE_SIG   = { ...FAKE_PHOTO };

// ── Main render ───────────────────────────────────────────────────────────────

export async function render() {
  // Wire global handlers
  window.__simSelect  = id => selectShipment(id);
  window.__simStep    = id => doStep(id);
  window.__simStart   = id => startRun(id);
  window.__simStop    = id => stopRun(id);
  window.__simReset   = id => doReset(id);
  window.__simStopAll = async () => { for (const id of [...S.running]) stopRun(id); await req('/simulator/stop-all', { method: 'POST', body: {} }).catch(() => {}); logTrack('All stopped', 'info'); };
  window.__simRefresh = () => { loadTrackShipments(); loadLifecycle(); };
  window.__simSpeed   = (id, v) => {
    const n = Number(v); S.speeds[id] = n;
    const lbl = $(`sim-spd-${id}`); if (lbl) lbl.textContent = `${speedLabel(n)} (${n}×)`;
    if (S.running.has(id)) { stopRun(id); setTimeout(() => startRun(id), 200); }
  };

  window.__simTab = id => { S.activeTab = id; renderLifecyclePanel(); };
  window.__simRefreshLifecycle = () => loadLifecycle();

  window.__simAct = async e => { e.preventDefault(); await simAct(e.target); };

  window.__simCreateShipment = async e => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(e.target));
    const { storeId, ...fields } = data;
    if (!storeId) { toast('Select a store account'); return; }
    try {
      const r = await req('/simulator/create-shipment', { method: 'POST', body: { asUserId: storeId, ...fields } });
      logLife(`Shipment created: ${r.id}`, 'ok');
      toast(`Created ${r.id}`);
      await loadLifecycle();
    } catch (e) { logLife('Create failed: ' + e.message, 'err'); toast(e.message); }
  };

  window.__simOffer = async e => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(e.target));
    const asUserId = data.brokerId;
    if (!asUserId || !data.shipmentId || !data.driverId) { toast('Fill in all fields'); return; }
    try {
      const r = await req('/simulator/act', { method: 'POST', body: { asUserId, shipmentId: data.shipmentId, action: 'offer', payload: { driverId: data.driverId } } });
      logLife(`Offered ${data.shipmentId} to driver → ${r.status}`, 'ok');
      toast(`Offered → ${r.status}`);
      await loadLifecycle(); await loadTrackShipments();
    } catch (e) { logLife('Offer failed: ' + e.message, 'err'); toast(e.message); }
  };

  window.__simLoadDrivers = async shipmentId => {
    if (!shipmentId || shipmentId.length < 4) return;
    try {
      const drivers = await req(`/simulator/drivers?shipment=${encodeURIComponent(shipmentId)}`);
      const sel = $('sim-driver-select'); if (!sel) return;
      sel.innerHTML = drivers.filter(d => d.fits).map(d =>
        `<option value="${E(d.id)}">${E(d.name)} · ${E(d.type||'')} · ${d.kg||0}kg</option>`
      ).join('') || '<option value="">No fitting drivers</option>';
    } catch {}
  };

  window.__simAutoRun = async e => {
    e.preventDefault();
    if (S.autoRunning) return;
    const data = Object.fromEntries(new FormData(e.target));
    const body = {
      storeId: data.storeId, brokerId: data.brokerId, driverId: data.driverId,
      shipmentId: data.shipmentId || undefined,
      pickup: data.pickup, destination: data.destination,
      goods: data.goods, pallets: Number(data.pallets) || 4,
      kg: Number(data.kg) || 900, type: data.type,
    };
    if (!body.storeId || !body.brokerId || !body.driverId) { toast('Select store, broker, and driver'); return; }

    S.autoRunning = true;
    renderLifecyclePanel(); // re-render to disable button

    const logEl = $('sim-autorun-log') || S.lifecycleLogEl;
    function logAuto(msg, type = 'info') {
      if (!logEl) return;
      const el = document.createElement('div');
      el.className = `entry ${type}`;
      el.textContent = `[${new Date().toLocaleTimeString('en-CA',{hour12:false})}] ${msg}`;
      logEl.prepend(el);
    }

    try {
      const es = new EventSource('/api/simulator/auto-run?' + new URLSearchParams({ _t: Date.now() }));
      // SSE is GET-only; use fetch with POST instead
      es.close();

      const res = await fetch('/api/simulator/auto-run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (await getToken()) },
        body: JSON.stringify(body),
      });

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split('\n');
        buf = lines.pop();
        for (const line of lines) {
          if (!line.startsWith('data: ')) continue;
          try {
            const d = JSON.parse(line.slice(6));
            const type = d.ok === false ? 'err' : d.type === 'done' ? 'ok' : 'info';
            logAuto(d.label || d.error || d.type || JSON.stringify(d), type);
            logLife(d.label || d.error || d.type, type);
          } catch {}
        }
      }

      await loadLifecycle();
      await loadTrackShipments();
      toast('Auto-run complete!');
    } catch (err) {
      logAuto('Auto-run error: ' + err.message, 'err');
      toast(err.message);
    } finally {
      S.autoRunning = false;
      renderLifecyclePanel();
    }
  };

  const html = `
    <div class="heading">
      <div>
        <h1>Delivery Simulator</h1>
        <p>Test every role and every step — no phone, no store account, no driver needed.</p>
      </div>
      <div class="row" style="gap:8px">
        <button class="btn light" onclick="window.__simRefresh()">↻ Refresh</button>
        <button class="btn" style="background:#b14932" onclick="window.__simStopAll()">■ Stop GPS</button>
      </div>
    </div>

    <div class="sim-grid">
      <!-- Left col: GPS tracker + map -->
      <div>
        <div class="sim-card" style="margin-bottom:12px">
          <h3>GPS simulation — active deliveries</h3>
          <div id="sim-track-list"><span class="muted">Loading…</span></div>
        </div>
        <div class="sim-card">
          <h3>GPS log</h3>
          <div class="sim-log" id="sim-track-log"></div>
        </div>
        <div class="sim-card sim-map-panel" style="margin-top:12px">
          <h3>Live map</h3>
          <div id="sim-map-area"><div class="sim-empty">Select a delivery above.</div></div>
        </div>
      </div>

      <!-- Right col: lifecycle -->
      <div id="sim-lifecycle-panel">
        <div class="sim-empty">Loading lifecycle panel…</div>
      </div>
    </div>`;

  setTimeout(async () => {
    S.trackLogEl = $('sim-track-log');
    logTrack('Simulator ready', 'info');
    await Promise.all([loadTrackShipments(), loadLifecycle()]);
    setInterval(() => { if (!S.running.size) loadTrackShipments(); }, 20000);
    setInterval(() => loadLifecycle(), 30000);
  }, 0);

  return html;
}

// ── Token helper (read from session storage, same as shared session.js) ───────
async function getToken() {
  try {
    const raw = sessionStorage.getItem('yyc.session');
    if (raw) return JSON.parse(raw).token || '';
  } catch {}
  const { session } = await import('/shared/js/session.js');
  return session.state.token || '';
}
