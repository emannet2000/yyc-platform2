import {
  buildReport, decisionImpact, dispatchProgress, exerciseProgress, loadPractice, normalizeSetup, parseSetup,
  readRuns, readSetup, receiverTracking, runSummary, savePractice, writeRuns, writeSetup,
} from './practice-session.js';

const roles = {store: 'Store', broker: 'Broker', driver: 'Driver', receiver: 'Receiver'};
const drivers = [
  {name: 'Alex Demo', truck: 'Box truck', kg: 1000, available: true},
  {name: 'Sam Demo', truck: 'Box truck', kg: 4500, available: true},
  {name: 'Casey Demo', truck: 'Flatbed', kg: 6500, available: true},
  {name: 'Morgan Demo', truck: 'Flatbed', kg: 9000, available: true},
  {name: 'Riley Demo', truck: 'Box truck', kg: 6000, available: false},
];
const destinations = [
  {name: 'Demo storefront', receiver: 'Jordan Demo'},
  {name: 'Demo market', receiver: 'Taylor Demo'},
];
const flow = {
  draft: ['Draft', 'store', 'Submit booking', 'Choose the sample load and delivery window.'],
  quoting: ['Awaiting quote', 'broker', 'Send quote', 'Enter a price for the store to review.'],
  revising: ['Quote revision requested', 'broker', 'Send revised quote', 'Update the price and send it back to the store.'],
  quoted: ['Quote ready', 'store', 'Accept quote', 'Review the broker’s quote and approve it to start dispatch.'],
  dispatch: ['Ready to assign', 'broker', 'Offer job', 'Compare each driver’s truck, capacity, and availability.'],
  offered: ['Offered', 'driver', 'Accept job', 'The selected driver can accept or decline the job.'],
  assigned: ['Assigned', 'driver', 'Confirm pickup', 'The sample load is ready at the warehouse.'],
  transit: ['In transit', 'driver', 'Complete drop-off', 'Attach a sample photo and signature for this stop.'],
  exception: ['Delivery issue reported', 'broker', 'Authorize retry', 'The driver found nobody available at the drop-off. Decide whether to retry or return the remaining cargo.'],
  retry: ['Retry authorized', 'driver', 'Start retry', 'The receiver is ready for another attempt.'],
  returning: ['Returning to warehouse', 'driver', 'Confirm return', 'Confirm the remaining cargo was accepted back at the warehouse.'],
  returned: ['Returned to warehouse', null, '', 'The undelivered cargo has been returned. Any earlier drop-offs remain complete.'],
  delivered: ['Delivered', null, '', 'Every drop-off has been completed.'],
};

const byId = id => document.getElementById(id);
const roleButtons = [...document.querySelectorAll('[data-role]')];
const action = byId('practice-action');
const alternative = byId('practice-alternative');
const handoff = byId('practice-handoff');
const photo = byId('practice-photo');
const signature = byId('practice-signature');
const samplePhoto = byId('sample-photo');
const driverChoice = byId('driver-choice');
const reviewStop = byId('review-stop');
const weight = byId('weight');
const guidedMode = byId('guided');
const amount = byId('quote-amount');
const money = new Intl.NumberFormat('en-CA', {style: 'currency', currency: 'CAD'});

let role, phase, booking, quote, driver, lastOffer, receipt, proof, events, updates;
let secondStopMissed, secondStopRetried, decision, quoteRevised, interruptedDriver, reassigned;
let gps, feedback;
const fleetInputs = [...document.querySelectorAll('[name="demo-driver"]')];
const defaultFleet = drivers.flatMap((driver, index) => driver.available ? [index] : []);
const runsSelect = byId('saved-run');
const linkedSetup = parseSetup(new URL(location.href).searchParams.get('setup'));
byId('linked-setup').hidden = !linkedSetup;
const guides = {
  recovery: {
    title: 'Recover a missed second drop-off',
    instructions: 'Complete the first stop, report the second receiver unavailable, then retry the second drop-off.',
    progress: () => exerciseProgress({booking, receipt, secondStopMissed, secondStopRetried, phase}),
  },
  dispatch: {
    title: 'Recover a declined or expired offer',
    instructions: 'Revise the quote, simulate a decline as Driver or an expiry as Broker, and reassign the shipment. A 500 kg box-truck load gives you two eligible drivers.',
    progress: () => dispatchProgress({booking, quoteRevised, interruptedDriver, reassigned, phase}),
  },
};
const draftFields = ['cargo', 'weight', 'truck', 'window', 'route-length', 'quote-amount',
  'stop-one', 'stop-two', 'issue-trigger'];
let restored = false;

function snapshot() {
  const form = Object.fromEntries(draftFields.map(id => [id, byId(id).value]));
  return {version: 1, role, phase, booking, quote, driver, lastOffer, receipt, proof,
    events, updates, form, guide: guidedMode.value, secondStopMissed, secondStopRetried, decision,
    quoteRevised, interruptedDriver, reassigned, gps, feedback, fleet: currentFleet(),
    selectedDriver: driverChoice.value, selectedStop: reviewStop.value};
}

function persist() {
  const saved = savePractice(snapshot());
  byId('save-status').textContent = saved
    ? restored ? 'Saved session restored. Changes save in this browser.' : 'Progress saves in this browser.'
    : 'Browser storage unavailable. Keep this tab open to retain progress.';
}

function restore(saved) {
  ({role, phase, booking, quote, driver, lastOffer, receipt, proof, events, updates,
    secondStopMissed, secondStopRetried, decision} = saved);
  quoteRevised = saved.quoteRevised ?? false;
  interruptedDriver = saved.interruptedDriver ?? null;
  reassigned = saved.reassigned ?? false;
  for (const id of draftFields) {
    if (typeof saved.form[id] === 'string') byId(id).value = saved.form[id];
  }
  byId('stop-one').value = saved.form['stop-one'] || destinations[0].name;
  byId('stop-two').value = saved.form['stop-two'] || destinations[1].name;
  byId('issue-trigger').value = saved.form['issue-trigger'] || 'manual';
  setFleet(saved.fleet ?? defaultFleet);
  gps = saved.gps ?? {offline: false, reviewed: false, tick: 0};
  if (!saved.gps && ['transit', 'exception', 'retry', 'returning', 'returned', 'delivered'].includes(phase)) {
    checkpoint(receipt.at(-1)?.name || 'Demo warehouse');
  }
  feedback = saved.feedback ?? '';
  guidedMode.value = saved.guide ?? (saved.guided ? 'recovery' : 'free');
  if (saved.selectedDriver && booking) renderDrivers(saved.selectedDriver);
  if (saved.selectedStop) renderReceipt(false, false, saved.selectedStop);
  restored = true;
  render();
}

function reset() {
  role = 'store';
  phase = 'draft';
  booking = null;
  quote = null;
  driver = null;
  lastOffer = null;
  receipt = [];
  proof = {photo: false, signature: false};
  events = [];
  updates = [];
  secondStopMissed = false;
  secondStopRetried = false;
  decision = null;
  quoteRevised = false;
  interruptedDriver = null;
  reassigned = false;
  gps = {offline: false, reviewed: false, tick: 0};
  feedback = '';
  restored = false;
  byId('cargo').selectedIndex = 0;
  weight.value = '500';
  byId('truck').selectedIndex = 0;
  byId('window').selectedIndex = 0;
  byId('route-length').value = guidedMode.value === 'recovery' ? '2' : '1';
  amount.value = '125';
  byId('stop-one').value = destinations[0].name;
  byId('stop-two').value = destinations[1].name;
  byId('issue-trigger').value = 'manual';
  setFleet(defaultFleet);
  byId('run-comparison').hidden = true;
  byId('setup-link-field').hidden = true;
  driverChoice.replaceChildren();
  reviewStop.replaceChildren();
  showError('');
  render();
}

function list(id, entries) {
  byId(id).replaceChildren(...entries.map(text => {
    const item = document.createElement('li');
    item.textContent = text;
    return item;
  }));
}

function showError(text) {
  const error = byId('practice-error');
  error.textContent = text;
  error.hidden = !text;
}

function currentFleet() {
  return fleetInputs.filter(input => input.checked).map(input => Number(input.value));
}

function setFleet(indices) {
  for (const input of fleetInputs) input.checked = indices.includes(Number(input.value));
}

function getSetup() {
  return normalizeSetup({
    cargo: byId('cargo').value, weight: weight.value, truck: byId('truck').value,
    window: byId('window').value, route: byId('route-length').value, trigger: byId('issue-trigger').value,
    stops: [byId('stop-one').value, byId('stop-two').value], fleet: currentFleet(),
  });
}

function applySetup(setup) {
  guidedMode.value = 'free';
  byId('cargo').value = setup.cargo;
  weight.value = String(setup.weight);
  byId('truck').value = setup.truck;
  byId('window').value = setup.window;
  byId('route-length').value = setup.route;
  byId('stop-one').value = setup.stops[0];
  byId('stop-two').value = setup.stops[1];
  byId('issue-trigger').value = setup.trigger;
  setFleet(setup.fleet);
  showError('');
  render();
}

function availableDriver(driver) {
  return booking.fleet ? booking.fleet.includes(drivers.indexOf(driver)) : driver.available;
}

function fit(driver) {
  if (!availableDriver(driver)) return 'Unavailable';
  if (driver.truck !== booking.truck) return 'Wrong truck type';
  if (driver.kg < booking.weight) return 'Over capacity';
  return 'Fits load';
}

function renderDrivers(previous = driverChoice.value) {
  const options = drivers.map((candidate, index) => {
    const option = document.createElement('option');
    const reason = fit(candidate);
    const available = availableDriver(candidate);
    const availability = available ? 'Available' : 'Unavailable';
    option.value = String(index);
    option.disabled = reason !== 'Fits load';
    option.textContent = `${candidate.name} · ${candidate.truck} · ${candidate.kg.toLocaleString()} kg · ${availability}${available ? ' · ' + reason : ''}`;
    return option;
  });
  const available = options.filter(option => !option.disabled);
  driverChoice.replaceChildren(...options);
  const selected = available.find(option => option.value === previous && option.value !== lastOffer) ||
    available.find(option => option.value !== lastOffer) || available[0];
  driverChoice.value = selected?.value ?? '';
  let note = 'Only available drivers whose trucks fit the load can be selected.';
  if (!available.length) {
    note = 'No demo driver fits this load. Switch to Store to edit the booking.';
  } else if (guidedMode.value === 'dispatch' && interruptedDriver &&
    !available.some(option => drivers[Number(option.value)].name !== interruptedDriver)) {
    note = 'A different driver is needed for this exercise. Switch to Store to choose a lighter load.';
  }
  byId('dispatch-note').textContent = note;
  byId('practice-hint').textContent = note;
  return Boolean(selected);
}

function nextStop() {
  return booking?.stops[receipt.length];
}

function extraAction() {
  if (phase === 'quoted' && role === 'store') return ['Request revised quote', 'revise'];
  if (phase === 'dispatch' && role === 'store') return ['Edit booking', 'edit'];
  if (phase === 'offered' && role === 'driver') return ['Decline offer', 'decline'];
  if (phase === 'offered' && role === 'broker') return ['Simulate offer expiry', 'expire'];
  if (phase === 'transit' && role === 'driver') return ['Report receiver unavailable', 'issue'];
  if (phase === 'exception' && role === 'broker') return ['Return remaining cargo', 'return'];
  return [];
}

function renderReceipt(showReceipt, collecting, previous = reviewStop.value) {
  reviewStop.replaceChildren(...receipt.map(({name}, index) => {
    const option = document.createElement('option');
    option.value = String(index);
    option.textContent = name;
    return option;
  }));
  if (receipt[Number(previous)] && previous !== '') reviewStop.value = previous;
  const selected = receipt[Number(reviewStop.value)];
  byId('proof-selector').hidden = receipt.length < 2;
  list('receipt-stops', receipt.map(stop => {
    const proofLabel = stop.review?.state === 'requested' ? 'Correction requested' :
      stop.review?.state === 'corrected' ? 'Correction ready for review' :
      stop.review?.state === 'approved' ? 'Corrected proof approved' : 'Photo and signature attached';
    return `${stop.name} · Received by ${stop.receiver} · ${proofLabel}`;
  }));
  const flagged = selected?.review?.state === 'requested' ? selected.review.reason : null;
  const showPhoto = Boolean((collecting && proof.photo) || (showReceipt && selected));
  const showSignature = Boolean((collecting && proof.signature) || (showReceipt && selected && flagged !== 'signature'));
  byId('practice-attachment').hidden = !showPhoto;
  if (showPhoto && !samplePhoto.getAttribute('src')) samplePhoto.src = '/simulator/sample-dropoff.png';
  samplePhoto.classList.toggle('proof-unreadable', Boolean(showReceipt && flagged === 'photo'));
  byId('practice-signed-by').hidden = !showSignature;
  byId('signature-name').textContent = (collecting ? nextStop() : selected)?.receiver || '';
  renderProofReview(showReceipt && selected ? selected : null);

}

const proofLabels = {photo: 'Unreadable photo', signature: 'Missing signature'};

function renderProofReview(stop) {
  const reviewer = role === 'store' || role === 'broker';
  const state = stop?.review?.state;
  const canFlag = stop && reviewer && (!state || state === 'approved');
  const canCorrect = stop && role === 'driver' && state === 'requested';
  const canApprove = stop && reviewer && state === 'corrected';
  byId('proof-review-tools').hidden = !stop || (!reviewer && !state);
  byId('proof-flag-fields').hidden = !canFlag;
  const button = byId('proof-review-action');
  button.hidden = !(canFlag || canCorrect || canApprove);
  button.textContent = canFlag ? 'Request proof correction' :
    canApprove ? 'Approve corrected proof' : stop?.review?.reason === 'photo' ? 'Replace sample photo' : 'Add missing sample signature';
  byId('proof-review-status').textContent = state === 'requested' ? `Correction requested · ${proofLabels[stop.review.reason]}` :
    state === 'corrected' ? 'The driver submitted corrected proof. Store or Broker can approve it.' :
    state === 'approved' ? 'Corrected proof approved.' : 'Review the sample photo and signature.';
}

function stopOutcomes() {
  return (booking?.stops || []).map((stop, index) => {
    const outcome = index < receipt.length ? `Delivered to ${stop.receiver}${receipt[index].review?.state === 'requested' ? ' · proof correction requested' :
        receipt[index].review?.state === 'corrected' ? ' · corrected proof awaiting review' : ' with proof'}` :
      phase === 'returned' ? 'Cargo returned' : 'Pending';
    return `${stop.name} · ${outcome}`;
  });
}

function renderTraining() {
  const guide = guides[guidedMode.value];
  byId('exercise-choice').hidden = phase !== 'draft';
  byId('exercise-progress').hidden = !guide;
  byId('route-length').disabled = guidedMode.value === 'recovery';
  if (guide) {
    byId('exercise-instructions').textContent = guide.instructions;
    const {objectives, feedback} = guide.progress();
    list('exercise-objectives', objectives.map(([label, done]) => `${done ? 'Complete' : 'To do'} · ${label}`));
    byId('exercise-feedback').textContent = feedback;
  }
  byId('decision-impact').hidden = !decision;
  if (decision) {
    const {retry, returned, result} = decisionImpact(decision);
    byId('retry-impact').textContent = retry;
    byId('return-impact').textContent = returned;
    byId('impact-result').textContent = result;
  }
  list('session-stops', stopOutcomes());
}

function checkpoint(position) {
  if (gps.offline) return;
  gps.tick += 1;
  const minute = 30 + (gps.tick - 1) * 5;
  gps.position = position;
  gps.time = `${1 + Math.floor(minute / 60)}:${String(minute % 60).padStart(2, '0')} PM`;
}

function renderTracking() {
  const projected = receiverTracking({phase, booking, receipt, gps, updates});
  const moving = ['transit', 'exception', 'retry', 'returning'].includes(phase);
  byId('tracking-controls').hidden = !gps.position && role !== 'receiver';
  byId('gps-preview').textContent = `${projected.status} · ${projected.position} · ETA: ${projected.eta}`;
  byId('gps-toggle').hidden = role !== 'driver' || !moving;
  byId('gps-toggle').textContent = gps.offline ? 'Restore GPS signal' : 'Simulate GPS outage';
  byId('gps-report').hidden = role !== 'broker' || !moving || !gps.offline || gps.reviewed;
}

function decisionHint(guidance) {
  if (gps.offline && role === 'broker') return 'Check the last reported location. Wait for a fresh GPS fix before quoting an ETA.';
  if (phase === 'transit' && role === 'driver') return 'Each stop needs its own photo and signature. Report an unavailable receiver before completing the stop.';
  if (phase === 'exception') return 'Compare retry and return below. A return keeps earlier completed stops intact.';
  if (phase === 'offered') return 'Switch to Driver to accept or decline. Switch to Broker to simulate expiry.';
  return guidance;
}

function render() {
  const [status, owner, label, guidance] = flow[phase];
  const canAct = owner === role;
  const collecting = canAct && phase === 'transit';
  const dispatching = canAct && phase === 'dispatch';
  byId('practice-hint').textContent = decisionHint(guidance);
  const fits = dispatching && renderDrivers();
  const isReceiver = role === 'receiver';
  const showReceipt = receipt.length > 0 && (role === 'store' || role === 'broker' || (role === 'driver' && !collecting));
  const [extraLabel, extraKey] = extraAction();

  for (const button of roleButtons) button.setAttribute('aria-pressed', String(button.dataset.role === role));
  byId('practice-status').textContent = status;
  byId('booking-summary').textContent = booking
    ? `${booking.cargo} · ${booking.weight} kg · ${booking.truck} · ${booking.window} · ${receipt.length} of ${booking.stops.length} drop-offs complete`
    : 'Demo warehouse pickup';
  const stop = nextStop();
  byId('practice-summary').textContent = isReceiver
    ? (updates.at(-1) || 'Your sample delivery is being arranged.')
    : phase === 'offered' ? `${driver.name} has the offer.`
    : stop && ['transit', 'exception', 'retry'].includes(phase) ? `${stop.name}. ${guidance}` : guidance;
  byId('booking-fields').hidden = !(canAct && phase === 'draft');
  byId('quote-fields').hidden = !(canAct && ['quoting', 'revising'].includes(phase));
  const quoteInfo = byId('practice-quote');
  quoteInfo.hidden = quote === null || !['store', 'broker'].includes(role);
  quoteInfo.textContent = quote === null ? '' : `Delivery quote · ${money.format(quote)} CAD`;
  byId('dispatch-fields').hidden = !dispatching;
  byId('practice-proof').hidden = !collecting;
  byId('proof-status').textContent = `${Number(proof.photo) + Number(proof.signature)} of 2 proof items attached`;
  photo.disabled = proof.photo;
  signature.disabled = proof.signature;
  action.hidden = !canAct;
  action.textContent = label;
  action.disabled = Boolean((dispatching && !fits) || (collecting && !(proof.photo && proof.signature)));
  alternative.hidden = !extraKey;
  alternative.textContent = extraLabel || '';
  handoff.hidden = !owner || canAct;
  handoff.textContent = owner ? `Switch to ${roles[owner]}` : '';
  byId('practice-receipt').hidden = !showReceipt;
  renderReceipt(showReceipt, collecting);
  byId('practice-updates').hidden = !isReceiver;
  byId('practice-updates-empty').hidden = updates.length > 0;
  byId('practice-update-list').hidden = updates.length === 0;
  byId('session-no-updates').hidden = updates.length > 0;
  byId('session-outcome').textContent = booking ? `Outcome · ${status} · ${receipt.length} of ${booking.stops.length} drop-offs complete` : 'Outcome · Draft';
  list('practice-update-list', updates);
  list('session-updates', updates);
  list('session-actions', events);
  renderTraining();
  renderTracking();
  byId('decision-feedback').textContent = feedback || 'Feedback appears after you make a decision.';
  if (!byId('run-comparison').hidden) showRunComparison();
  persist();
}

function transition(next, note, update, explanation = '') {
  feedback = explanation || note;
  events.push(`${roles[role]} · ${note}`);
  if (update) updates.push(update);
  phase = next;
  render();
  const focus = [handoff, action, photo].find(control => !control.hidden && !control.disabled &&
    (control !== photo || !byId('practice-proof').hidden));
  (focus || roleButtons.find(button => button.dataset.role === role)).focus();
}

const primaryActions = {
  draft() {
    const setup = getSetup();
    if (!weight.reportValidity() || !setup) {
      return showError('Enter a valid weight and stop names. A missed second stop requires two drop-offs.');
    }
    booking = {...setup, stops: destinations.slice(0, Number(setup.route)).map((stop, index) => (
      {...stop, name: setup.stops[index]}
    ))};
    transition('quoting', `Submitted booking for ${booking.weight} kg and ${booking.stops.length} drop-off(s).`);
  },
  quoting: sendQuote,
  revising: sendQuote,
  quoted() { transition('dispatch', `Accepted the ${money.format(quote)} quote.`); },
  dispatch() {
    const selected = drivers.find((_, index) => String(index) === driverChoice.value);
    if (!selected || fit(selected) !== 'Fits load') return;
    driver = selected;
    lastOffer = driverChoice.value;
    transition('offered', `Offered the job to ${driver.name}.`, null,
      `${driver.name} was available with a ${driver.truck.toLowerCase()} rated for ${driver.kg} kg. The ${booking.weight} kg load fits.`);
  },
  offered() {
    reassigned = Boolean(interruptedDriver && driver.name !== interruptedDriver);
    transition('assigned', `${driver.name} accepted the offer.`);
  },
  assigned() {
    checkpoint('Demo warehouse');
    transition('transit', 'Confirmed pickup.', 'Pickup confirmed. The shipment is on its way.');
    if (booking.trigger === 'gps') loseSignal('Scenario');
  },
  transit() {
    if (!proof.photo || !proof.signature) return;
    const stop = nextStop();
    receipt.push({...stop});
    checkpoint(stop.name);
    proof = {photo: false, signature: false};
    transition(nextStop() ? 'transit' : 'delivered', `Completed ${stop.name} with photo and signature.`,
      `Delivered to ${stop.receiver} at ${stop.name}.`,
      nextStop() ? 'Proof is on record for this stop. Collect new proof at the next drop-off.' :
        'All drop-offs have proof on record. Switch to Store or Broker to review the receipt.');
    if (receipt.length === 1 && nextStop() && booking.trigger === 'missed') extraActions.issue();
  },
  exception() {
    decision.choice = 'retry';
    transition('retry', `Authorized a retry at ${nextStop().name}.`, `A retry has been scheduled at ${nextStop().name}.`,
      'A retry preserves the chance to complete the remaining stops and gives the receiver a new plan.');
  },
  retry() {
    if (receipt.length === 1) secondStopRetried = true;
    transition('transit', `Started retry at ${nextStop().name}.`);
  },
  returning() {
    checkpoint('Demo warehouse');
    transition('returned', 'Confirmed the remaining cargo was returned.', 'The undelivered cargo has been returned to the warehouse.');
  },
};

function sendQuote() {
  if (!amount.reportValidity() || !amount.value) return showError('Enter a quote from $1 to $10,000.');
  const updatedQuote = Number(amount.value);
  if (phase === 'revising' && updatedQuote !== quote) quoteRevised = true;
  quote = updatedQuote;
  transition('quoted', `Sent a ${money.format(quote)} quote.`);
}

const extraActions = {
  revise() { transition('revising', 'Requested a revised quote.'); },
  edit() {
    quote = null;
    booking = null;
    quoteRevised = false;
    interruptedDriver = null;
    reassigned = false;
    transition('draft', 'Reopened the booking to edit its load or route.');
  },
  decline() {
    interruptedDriver = driver.name;
    transition('dispatch', `${driver.name} declined the offer.`, null, 'The job is available again. Compare eligible drivers and send a new offer.');
  },
  expire() {
    interruptedDriver = driver.name;
    transition('dispatch', `Simulated expiry of the offer to ${driver.name}.`, null, 'The expired offer cannot be accepted. Choose an eligible replacement.');
  },
  issue() {
    if (receipt.length === 1) secondStopMissed = true;
    decision = {completed: receipt.length, total: booking.stops.length, choice: null};
    proof = {photo: false, signature: false};
    transition('exception', `Reported receiver unavailable at ${nextStop().name}.`,
      `Delivery attempt missed at ${nextStop().name}. The broker is reviewing the next step.`);
  },
  return() {
    decision.choice = 'return';
    transition('returning', 'Directed the driver to return the remaining cargo.',
      'The undelivered cargo is on its way back to the warehouse.',
      'The return stops further drop-off attempts. Completed stops and their proof stay on record.');
  },
};

function viewAs(nextRole) {
  role = nextRole;
  showError('');
  render();
}

function loseSignal(actor = roles[role]) {
  gps.offline = true;
  gps.reviewed = false;
  feedback = 'GPS is offline. The receiver sees the last reported checkpoint with the ETA marked unavailable.';
  events.push(`${actor} · Simulated GPS signal loss at ${gps.position}.`);
  updates.push('Live tracking is temporarily unavailable. The last reported location remains visible.');
  render();
}

byId('gps-toggle').addEventListener('click', () => {
  if (!gps.offline) return loseSignal();
  gps.offline = false;
  checkpoint(phase === 'returning' ? 'En route to demo warehouse' : `En route to ${nextStop().name}`);
  transition(phase, 'Restored GPS and posted a fresh checkpoint.', 'Tracking is back and the ETA has refreshed.',
    'GPS has recovered. The receiver can see a fresh checkpoint and updated ETA.');
});
byId('gps-report').addEventListener('click', () => {
  gps.reviewed = true;
  transition(phase, `Reviewed last known location at ${gps.position}.`, null,
    'You verified the last known position. The ETA stays unavailable until the driver restores GPS.');
});
byId('proof-review-action').addEventListener('click', () => {
  const stop = receipt[Number(reviewStop.value)];
  if (!stop) return;
  const reviewer = role === 'store' || role === 'broker';
  const state = stop.review?.state;
  if (reviewer && (!state || state === 'approved')) {
    const reason = byId('proof-reason').value;
    if (!Object.hasOwn(proofLabels, reason)) return;
    stop.review = {reason, state: 'requested'};
    transition(phase, `Requested proof correction at ${stop.name}: ${proofLabels[reason]}.`, null,
      'The delivery stays recorded. Switch to Driver to submit corrected proof for this stop.');
  } else if (role === 'driver' && state === 'requested') {
    stop.review.state = 'corrected';
    transition(phase, `Submitted corrected proof for ${stop.name}.`, null,
      'The corrected proof is ready for Store or Broker to review.');
  } else if (reviewer && state === 'corrected') {
    stop.review.state = 'approved';
    transition(phase, `Approved corrected proof for ${stop.name}.`);
  }
});

function updateRunOptions(selection = runsSelect.value) {
  const runs = readRuns();
  runsSelect.replaceChildren(...runs.map(({name}) => {
    const option = document.createElement('option');
    option.value = name;
    option.textContent = name;
    return option;
  }));
  if (runs.some(run => run.name === selection)) runsSelect.value = selection;
  byId('load-run').disabled = !runs.length;
  byId('compare-run').disabled = !runs.length;
}

byId('save-run').addEventListener('click', () => {
  const name = byId('run-name').value.trim().slice(0, 60);
  const status = byId('run-status');
  if (!name) {
    status.textContent = 'Enter a name for this run.';
    return;
  }
  const runs = readRuns().filter(run => run.name !== name);
  runs.push({name, session: snapshot()});
  if (!writeRuns(runs)) {
    status.textContent = 'Could not save this named run in browser storage.';
    return;
  }
  status.textContent = `Saved “${name}”.`;
  updateRunOptions(name);
});
function selectedRun() {
  return readRuns().find(run => run.name === runsSelect.value);
}
byId('load-run').addEventListener('click', () => {
  const run = selectedRun();
  if (!run) return;
  byId('run-comparison').hidden = true;
  restore(run.session);
  byId('run-name').value = run.name;
  byId('run-status').textContent = `Resumed “${run.name}”.`;
});
function showRunComparison() {
  const run = selectedRun();
  if (!run) return;
  byId('compare-current').textContent = runSummary(snapshot());
  byId('compare-saved').textContent = `${run.name} · ${runSummary(run.session)}`;
  byId('run-comparison').hidden = false;
}
byId('compare-run').addEventListener('click', showRunComparison);
runsSelect.addEventListener('change', () => {
  if (!byId('run-comparison').hidden) showRunComparison();
});

byId('save-setup').addEventListener('click', () => {
  const setup = getSetup();
  if (!setup) {
    byId('setup-status').textContent = 'Complete the booking fields. The missed second stop requires a two-stop route.';
    return;
  }
  const link = new URL('/simulator/practice.html', location.origin);
  link.searchParams.set('setup', JSON.stringify(setup));
  byId('setup-link').value = link.href;
  byId('setup-link-field').hidden = false;
  byId('setup-status').textContent = writeSetup(setup) ?
    'Setup saved in this browser. Copy the link to share the fictional setup.' :
    'Browser storage unavailable. You can still copy the setup link.';
});
byId('load-setup').addEventListener('click', () => {
  const setup = readSetup();
  byId('setup-status').textContent = setup ? 'Saved setup loaded.' : 'No saved setup found in this browser.';
  if (setup) applySetup(setup);
});
byId('apply-linked-setup').addEventListener('click', () => {
  if (!linkedSetup) return;
  reset();
  applySetup(linkedSetup);
  byId('linked-setup').hidden = true;
  byId('cargo').focus();
});
for (const input of fleetInputs) input.addEventListener('change', persist);

for (const button of roleButtons) button.addEventListener('click', () => viewAs(button.dataset.role));
handoff.addEventListener('click', () => {
  viewAs(flow[phase][1]);
  (action.disabled ? roleButtons.find(button => button.dataset.role === role) : action).focus();
});
action.addEventListener('click', () => {
  if (role !== flow[phase][1]) return;
  showError('');
  primaryActions[phase]();
});
alternative.addEventListener('click', () => {
  showError('');
  extraActions[extraAction()[1]]?.();
});
photo.addEventListener('click', () => {
  proof.photo = true;
  render();
  (signature.disabled ? action : signature).focus();
});
signature.addEventListener('click', () => {
  proof.signature = true;
  render();
  (photo.disabled ? action : photo).focus();
});
reviewStop.addEventListener('change', () => {
  renderReceipt(true, false);
  persist();
});
driverChoice.addEventListener('change', persist);
for (const id of draftFields) byId(id).addEventListener('input', persist);
guidedMode.addEventListener('change', () => {
  if (guidedMode.value === 'recovery') byId('route-length').value = '2';
  if (guidedMode.value === 'dispatch') byId('route-length').value = '1';
  render();
});

byId('download-report').addEventListener('click', () => {
  const report = buildReport({
    outcome: byId('session-outcome').textContent,
    booking: byId('booking-summary').textContent,
    stops: stopOutcomes(),
    actions: events,
    updates,
    exercise: guides[guidedMode.value]
      ? guides[guidedMode.value].title + ' · ' + byId('exercise-feedback').textContent : '',
    impact: decision ? decisionImpact(decision) : null,
  });
  const url = URL.createObjectURL(new Blob([report], {type: 'text/html;charset=utf-8'}));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'yyc-practice-session.html';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
byId('print-report').addEventListener('click', () => window.print());
byId('practice-reset').addEventListener('click', () => {
  reset();
  byId('cargo').focus();
});

updateRunOptions();
const saved = loadPractice();
if (saved && Object.hasOwn(flow, saved.phase) && Object.hasOwn(roles, saved.role) && saved.proof) restore(saved);
else reset();
