import {
  acceptOffer, advanceClock, completeStop, depot, evaluate, exercises, formatClock, handoff,
  newShift, nextAction, offerJob, reportGps, resequence, routeProjection, shipmentRisk,
} from './dispatch-model.js';

const byId = id => document.getElementById(id);
const el = (tag, text) => {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
};
const statuses = {ready: 'Ready', offered: 'Offered', assigned: 'On the road', delivered: 'Delivered'};
const activeKey = 'yyc.simulator.dispatch.active.v1';
const savedKey = 'yyc.simulator.dispatch.saved.v1';
const exerciseSelect = byId('exercise');
const shipmentSelect = byId('shipment');
const truckSelect = byId('truck');
const savedSelect = byId('saved-shift');
const ctx = byId('route-map').getContext('2d');
let preview = null;

function read(key) {
  try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
}

function write(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

function validShift(value) {
  return value?.version === 1 && Object.hasOwn(exercises, value.exercise) &&
    value.shipments?.length === 3 && value.trucks?.length === 2 && Array.isArray(value.events);
}

const requested = new URL(location.href).searchParams.get('exercise');
const validRequest = Object.hasOwn(exercises, requested);
const stored = read(activeKey);
let shift = validShift(stored) ? stored : newShift(validRequest ? requested : 'priority');

function choices(select, values, preferred = select.value) {
  select.replaceChildren(...values.map(({value, text, disabled}) => {
    const option = el('option', text);
    option.value = value;
    option.disabled = Boolean(disabled);
    return option;
  }));
  const best = values.find(option => option.value === preferred && !option.disabled) ||
    values.find(option => !option.disabled);
  select.value = best?.value ?? '';
}

function cell(row, text, heading = false) {
  const node = el(heading ? 'th' : 'td', text);
  if (heading) node.scope = 'row';
  row.append(node);
  return node;
}

function currentShipment() {
  return shift.shipments.find(shipment => shipment.id === shipmentSelect.value) || shift.shipments[0];
}

function assignedTruck(shipment) {
  return shift.trucks.find(truck => truck.id === shipment.truck);
}

function renderExercise() {
  const selected = exercises[exerciseSelect.value];
  byId('exercise-goal').textContent = selected.goal;
  byId('active-exercise').textContent = `Active exercise · ${exercises[shift.exercise].title}`;
  const url = new URL('/simulator/dispatch.html', location.origin);
  url.searchParams.set('exercise', exerciseSelect.value);
  byId('exercise-link').value = url.href;
}

function renderBoard() {
  byId('dispatch-rows').replaceChildren(...shift.shipments.map(shipment => {
    const row = el('tr');
    const heading = cell(row, undefined, true);
    const inspect = el('button', `${shipment.id} · ${shipment.cargo} · ${shipment.weight} kg`);
    inspect.type = 'button';
    inspect.className = 'textbtn';
    inspect.addEventListener('click', () => {
      preview = null;
      shipmentSelect.value = shipment.id;
      renderPlanner();
      shipmentSelect.focus();
    });
    heading.append(inspect);
    cell(row, statuses[shipment.status]);
    cell(row, assignedTruck(shipment)?.name || 'Unassigned');
    cell(row, shipmentRisk(shift, shipment));
    cell(row, nextAction(shift, shipment));
    return row;
  }));

  const focused = document.activeElement?.dataset.gps;
  byId('fleet').replaceChildren(...shift.trucks.map(truck => {
    const card = el('div');
    card.className = 'lab-truck';
    card.append(el('h3', `${truck.name} · ${truck.kg} kg capacity`));
    const state = truck.gps ? `${truck.shipmentId} · GPS ${truck.stale ? 'stale' : 'fresh'} · ${truck.gps.name} at ${formatClock(truck.gps.minute)}` :
      truck.shipmentId ? `Reserved for ${truck.shipmentId}` : 'Available';
    card.append(el('p', state));
    if (truck.gps) {
      const update = el('button', `Post GPS update for ${truck.name}`);
      update.type = 'button';
      update.dataset.gps = truck.id;
      update.className = 'btn light small';
      update.addEventListener('click', () => apply(() => reportGps(shift, truck), 'Fresh location posted.'));
      card.append(update);
    }
    return card;
  }));
  if (focused) byId('fleet').querySelector(`[data-gps="${focused}"]`)?.focus();
}

function drawMap(shipment, rows, draft) {
  if (!ctx) return;
  const plot = point => [88 + point.x * 65, 154 - point.y * 27];
  ctx.fillStyle = '#edf2f8';
  ctx.fillRect(0, 0, 740, 250);

  const line = (stops, color, dashed = false) => {
    if (!stops.length) return;
    ctx.beginPath();
    ctx.moveTo(...plot(shipment.location));
    stops.forEach(({stop}) => ctx.lineTo(...plot(stop)));
    ctx.strokeStyle = color;
    ctx.lineWidth = dashed ? 5 : 10;
    ctx.lineCap = 'round';
    ctx.setLineDash(dashed ? [12, 9] : []);
    ctx.stroke();
    ctx.setLineDash([]);
  };

  line(rows, '#3e648a');
  line(draft, '#ad611d', true);
  function marker(point, label, color, offset = 0) {
    const [x, y] = plot(point);
    ctx.beginPath();
    ctx.arc(x, y + offset, 11, 0, 2 * Math.PI);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.fillStyle = '#18385c';
    ctx.font = '600 18px system-ui';
    ctx.textAlign = 'center';
    ctx.fillText(label, x, y + offset + 34);
  }
  marker(depot, 'Warehouse', '#18385c');
  for (const stop of shipment.stops) marker(stop, stop.name, stop.completed === null ? '#3e648a' : '#397156');
  const truck = assignedTruck(shipment);
  if (truck?.gps && truck.shipmentId === shipment.id) {
    marker(truck.gps, `${truck.name}${truck.stale ? ' · stale' : ''}`, truck.stale ? '#52647a' : '#397156', -24);
  }
}

function renderPlanner() {
  const shipment = currentShipment();
  const truck = assignedTruck(shipment);
  const ready = shipment.status === 'ready';
  const assigned = shipment.status === 'assigned';
  byId('offer-fields').hidden = !ready;
  choices(truckSelect, shift.trucks.map(candidate => ({
    value: candidate.id,
    text: `${candidate.name} · ${candidate.kg} kg${candidate.shipmentId ? ' · Busy' : candidate.kg < shipment.weight ? ' · Over capacity' : ' · Available'}`,
    disabled: Boolean(candidate.shipmentId || candidate.kg < shipment.weight),
  })));
  byId('offer').hidden = !ready;
  byId('offer').disabled = !truckSelect.value;
  byId('accept').hidden = shipment.status !== 'offered';
  byId('complete-stop').hidden = !assigned;
  byId('complete-stop').disabled = !assigned || shift.minute < shipment.leg.arrival;
  byId('preview-order').hidden = shipment.order.length < 2 || Boolean(preview);
  byId('confirm-order').hidden = !preview;
  byId('discard-order').hidden = !preview;
  let guidance = nextAction(shift, shipment);
  if (assigned && shift.minute < shipment.leg.arrival && truck.stale) {
    guidance += ` · Planned stop arrival ${formatClock(shipment.leg.arrival)}`;
  }
  byId('shipment-guidance').textContent = guidance;
  byId('route-location').textContent = truck?.gps && truck.shipmentId === shipment.id
    ? `${truck.name} last reported at ${truck.gps.name} at ${formatClock(truck.gps.minute)} · GPS ${truck.stale ? 'stale' : 'fresh'}`
    : `Route checkpoint · ${shipment.location.name}`;
  const current = routeProjection(shift, shipment);
  const draft = preview ? routeProjection(shift, shipment, preview) : [];
  const projection = (entry, index) => `Stop ${index + 1} · ${formatClock(entry.arrival)}${entry.late ? ' · outside window' : ''}`;
  byId('preview-column').hidden = !preview;
  byId('route-rows').replaceChildren(...current.map(({stop}, index) => {
    const row = el('tr');
    cell(row, stop.name, true);
    cell(row, `${formatClock(stop.opens)}–${formatClock(stop.closes)}`);
    cell(row, projection(current[index], index));
    if (preview) {
      const draftIndex = draft.findIndex(entry => entry.stop.id === stop.id);
      cell(row, projection(draft[draftIndex], draftIndex));
    }
    return row;
  }));
  const completed = shipment.stops.filter(stop => stop.completed !== null)
    .sort((a, b) => a.completed - b.completed);
  byId('completed-stops').textContent = completed.length
    ? 'Completed · ' + completed.map(stop => `${stop.name} at ${formatClock(stop.completed)}`).join(' · ')
    : 'No stops completed.';
  drawMap(shipment, current, draft);
}

function renderHandoff() {
  const active = shift.shipments.filter(shipment => shipment.status !== 'delivered');
  const items = active.map(shipment => {
    const status = statuses[shipment.status];
    const truck = assignedTruck(shipment);
    const risk = shipmentRisk(shift, shipment);
    return `${shipment.id} · ${status}${truck ? ' · ' + truck.name : ''} · ${risk}${truck?.stale ? ' · GPS stale' : ''} · ${nextAction(shift, shipment)}`;
  });
  byId('handoff-items').replaceChildren(...(items.length ? items : ['All shipments completed.']).map(text => el('li', text)));
}

function renderDebrief() {
  const criteria = evaluate(shift);
  byId('criteria').replaceChildren(...criteria.map(([label, achieved]) => el('li', `${achieved ? 'Met' : 'Open'} · ${label}`)));
  const met = criteria.filter(([, achieved]) => achieved).length;
  const late = shift.shipments.flatMap(shipment => shipment.stops).filter(stop => stop.missed).length;
  byId('debrief-status').textContent = `${met} of ${criteria.length} objectives met · ${late} missed stop window(s) · ${shift.minute - 540} simulated minutes elapsed`;
  const filter = byId('event-filter').value;
  const visible = shift.events.flatMap(({minute, type, text}, index) => {
    if (filter !== 'all' && filter !== type) return [];
    const item = el('li');
    const elapsed = minute - (shift.events[index - 1]?.minute ?? minute);
    item.append(el('time', formatClock(minute)), ` · ${text}${elapsed ? ` (${elapsed} min since prior event)` : ''}`);
    return [item];
  });
  byId('events-empty').hidden = visible.length > 0;
  byId('event-timeline').replaceChildren(...visible);
}

function availableArrival() {
  const arrivals = shift.shipments.filter(shipment => shipment.status === 'assigned' && shipment.leg.arrival > shift.minute)
    .map(shipment => shipment.leg.arrival);
  return Math.min(...arrivals);
}

function render() {
  byId('clock').textContent = formatClock(shift.minute);
  byId('broker').textContent = `Current broker · ${shift.broker}`;
  byId('next-arrival').disabled = !Number.isFinite(availableArrival());
  renderExercise();
  renderBoard();
  renderPlanner();
  renderHandoff();
  renderDebrief();
}

function apply(change, success, focus) {
  const problem = change();
  byId('feedback').textContent = problem || success;
  if (!problem) {
    render();
    if (!write(activeKey, shift)) byId('feedback').textContent += ' Browser storage is unavailable.';
    if (focus) byId(focus).focus();
  }
}

function namedShifts() {
  const saved = read(savedKey);
  return Array.isArray(saved) ? saved.filter(entry => entry?.name && validShift(entry.shift)) : [];
}

function showSaved(preferred = savedSelect.value) {
  const entries = namedShifts();
  choices(savedSelect, entries.map(({name}) => ({value: name, text: name})), preferred);
  byId('resume-shift').disabled = !entries.length;
}

shipmentSelect.addEventListener('change', () => {
  preview = null;
  renderPlanner();
});
byId('preview-order').addEventListener('click', () => {
  preview = [...currentShipment().order].reverse();
  renderPlanner();
  byId('confirm-order').focus();
});
byId('discard-order').addEventListener('click', () => {
  preview = null;
  renderPlanner();
  byId('preview-order').focus();
});
byId('confirm-order').addEventListener('click', () => apply(() => {
  const problem = resequence(shift, currentShipment(), preview || []);
  preview = null;
  if (problem) renderPlanner();
  return problem;
}, 'New stop order confirmed.', 'shipment'));
byId('offer').addEventListener('click', () => apply(() => offerJob(shift, currentShipment(),
  shift.trucks.find(truck => truck.id === truckSelect.value)), 'Offer sent. Accept it before the clock reaches expiry.', 'accept'));
byId('accept').addEventListener('click', () => apply(() => acceptOffer(shift, currentShipment()),
  'Offer accepted. Advance the clock to the first arrival.', 'next-arrival'));
byId('complete-stop').addEventListener('click', () => apply(() => {
  const problem = completeStop(shift, currentShipment());
  if (!problem) preview = null;
  return problem;
}, 'Stop completed. Review the new status or next stop.', 'shipment'));
for (const button of document.querySelectorAll('[data-minutes]')) {
  button.addEventListener('click', () => apply(() => advanceClock(shift, Number(button.dataset.minutes)), 'Clock advanced.'));
}
byId('next-arrival').addEventListener('click', () => {
  const next = availableArrival();
  if (Number.isFinite(next)) apply(() => advanceClock(shift, Math.min(60, next - shift.minute)), 'Clock advanced to the next arrival.');
});
byId('event-filter').addEventListener('change', renderDebrief);

exerciseSelect.addEventListener('change', renderExercise);
byId('start-exercise').addEventListener('click', () => {
  preview = null;
  shift = newShift(exerciseSelect.value);
  shipmentSelect.value = shift.shipments[0].id;
  apply(() => undefined, 'New exercise started. Named snapshots are available in Shift handoff.');
});
byId('copy-exercise').addEventListener('click', async () => {
  const field = byId('exercise-link');
  try {
    await navigator.clipboard.writeText(field.value);
    byId('share-feedback').textContent = 'Exercise link copied.';
  } catch {
    field.focus();
    field.select();
    byId('share-feedback').textContent = 'Copy the selected exercise link.';
  }
});
byId('save-shift').addEventListener('click', () => {
  const name = byId('shift-name').value.trim().slice(0, 60);
  const output = byId('handoff-feedback');
  if (!name) {
    output.textContent = 'Enter a snapshot name.';
    return;
  }
  const entries = namedShifts().filter(entry => entry.name !== name);
  entries.push({name, shift});
  const saved = write(savedKey, entries);
  output.textContent = saved ? `Saved “${name}”.` : 'Could not save this shift in browser storage.';
  if (saved) showSaved(name);
});
byId('resume-shift').addEventListener('click', () => {
  const entry = namedShifts().find(candidate => candidate.name === savedSelect.value);
  if (!entry) return;
  preview = null;
  shift = entry.shift;
  exerciseSelect.value = shift.exercise;
  apply(() => undefined, `Resumed “${entry.name}”. Review the open work before taking over.`);
  byId('handoff-feedback').textContent = `Resumed “${entry.name}”.`;
});
byId('takeover').addEventListener('click', () => {
  const broker = byId('incoming').value.trim().slice(0, 50);
  apply(() => handoff(shift, broker), `${broker} took over the shift.`);
  byId('handoff-feedback').textContent = byId('feedback').textContent;
});

choices(exerciseSelect, Object.entries(exercises).map(([value, exercise]) => ({value, text: exercise.title})),
  validRequest ? requested : shift.exercise);
choices(shipmentSelect, shift.shipments.map(shipment => ({value: shipment.id, text: `${shipment.id} · ${shipment.cargo}`})));
showSaved();
render();
