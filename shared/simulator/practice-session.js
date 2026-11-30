const storageKey = 'yyc.simulator.practice.v1';

export function savePractice(session) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(session));
    return true;
  } catch {
    return false;
  }
}

export function loadPractice() {
  try {
    const session = JSON.parse(localStorage.getItem(storageKey));
    if (session?.version === 1 && session.form && Array.isArray(session.receipt) &&
      Array.isArray(session.events) && Array.isArray(session.updates)) return session;
  } catch {
    // An unavailable or unreadable save starts a fresh practice session.
  }
  return null;
}

const runsKey = 'yyc.simulator.runs.v1';
const setupKey = 'yyc.simulator.setup.v1';

function readStored(key) {
  try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
}

function writeStored(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
}

export function readRuns() {
  const runs = readStored(runsKey);
  return Array.isArray(runs) ? runs.filter(run => run?.name && run.session?.version === 1) : [];
}
export const writeRuns = runs => writeStored(runsKey, runs);
export const readSetup = () => normalizeSetup(readStored(setupKey));
export const writeSetup = setup => writeStored(setupKey, setup);

export function normalizeSetup(value) {
  const weight = Number(value?.weight);
  if (!Number.isInteger(weight) || weight < 1 || weight > 20000 ||
    !['Cartons', 'Retail fixtures', 'Palletized goods'].includes(value.cargo) ||
    !['Box truck', 'Flatbed'].includes(value.truck) ||
    !['1:30 PM to 2:00 PM', '2:00 PM to 3:00 PM'].includes(value.window) ||
    !['1', '2'].includes(value.route) || !['manual', 'gps', 'missed'].includes(value.trigger) ||
    (value.trigger === 'missed' && value.route !== '2') || !Array.isArray(value.fleet) ||
    !value.fleet.every(index => Number.isInteger(index) && index >= 0 && index <= 4) ||
    !Array.isArray(value.stops) || value.stops.length !== 2 ||
    !value.stops.every(stop => typeof stop === 'string' && stop.trim() && stop.length <= 45)) return null;
  const {cargo, truck, window, route, trigger} = value;
  return {cargo, weight, truck, window, route, trigger, stops: value.stops.map(stop => stop.trim()),
    fleet: [...new Set(value.fleet)]};
}

export function parseSetup(text) {
  try { return normalizeSetup(JSON.parse(text)); } catch { return null; }
}

export function receiverTracking(session) {
  const {phase, booking, receipt = [], gps, updates = []} = session || {};
  const stop = booking?.stops[receipt.length]?.name;
  const location = gps?.position ? `${gps.position} · demo ${gps.time}${gps.offline ? ' · last known location' : ''}` : null;
  if (phase === 'delivered') return {status: 'Delivered', position: location || receipt.at(-1)?.name || 'Final drop-off', eta: 'Delivery complete', updates};
  if (phase === 'returned') return {status: 'Returned to warehouse', position: location || 'Demo warehouse', eta: 'Return complete', updates};
  if (!gps?.position) return {status: 'Preparing delivery', position: 'Waiting for the first location update', eta: 'Pending pickup', updates};
  const paused = phase === 'exception';
  const returning = phase === 'returning';
  return {
    status: paused ? 'Delivery attempt missed' : returning ? 'Returning to warehouse' : phase === 'retry' ? 'Retry scheduled' : 'On the way',
    position: location,
    eta: paused ? 'Awaiting a new delivery plan' : gps.offline ? 'Unavailable while GPS is offline' :
      returning ? '25 min to the demo warehouse' : phase === 'retry' ? `15 min to retry at ${stop}` : `12 min to ${stop}`,
    updates,
  };
}

export function runSummary(session) {
  const total = session.booking?.stops.length ?? 0;
  const decision = session.decision?.choice;
  return `${session.phase.replaceAll('-', ' ')} · ${session.receipt.length} of ${total} drops complete · ${session.updates.length} receiver update(s)${decision ? ' · ' + decision + ' selected' : ''}`;
}

export function exerciseProgress({booking, receipt, secondStopMissed, secondStopRetried, phase}) {
  const objectives = [
    ['Book two drop-offs', booking?.stops.length === 2],
    ['Complete the first stop with photo and signature', receipt.length >= 1],
    ['Report the second receiver unavailable', secondStopMissed],
    ['Authorize and start a retry for the second stop', secondStopRetried],
    ['Complete the retry with its own proof', secondStopRetried && receipt.length === 2],
  ];
  let feedback = objectives.find(([, complete]) => !complete)?.[0] || '';
  if (phase === 'returned') {
    feedback = receipt.length > 0
      ? 'Returning the remaining cargo kept the first stop complete. Start over to practice the retry path.'
      : 'The cargo was returned before either stop was completed. Start over to practice the retry path.';
  } else if (phase === 'delivered') {
    feedback = objectives.every(([, complete]) => complete)
      ? 'Exercise complete. You recovered the missed second stop and recorded proof at both stops.'
      : 'Both stops were delivered. To practice recovery, start over and report the second receiver unavailable before completing that stop.';
  } else if (feedback) {
    feedback = `Next objective: ${feedback}.`;
  }
  return {objectives, feedback};
}

export function dispatchProgress({booking, quoteRevised, interruptedDriver, reassigned, phase}) {
  const objectives = [
    ['Submit a booking', Boolean(booking)],
    ['Request and send a quote with a different price', quoteRevised],
    ['Decline an offer or simulate an expiry', Boolean(interruptedDriver)],
    ['Have a different driver accept the replacement offer', reassigned],
    ['Complete the delivery', phase === 'delivered'],
  ];
  const pending = objectives.find(([, complete]) => !complete);
  let feedback = pending ? `Next objective: ${pending[0]}.` :
    'Exercise complete. You revised the quote, recovered the offer, and delivered with a replacement driver.';
  if (phase === 'delivered' && pending) {
    feedback = `Delivery complete. Start over to practice the skipped step: ${pending[0]}.`;
  } else if (phase === 'returned') {
    feedback = 'The cargo was returned. Start over to practice finishing the delivery with your replacement driver.';
  }
  return {objectives, feedback};
}

export function decisionImpact({completed, total, choice}) {
  const retry = `Example: 15 minutes to another attempt. If the retries and remaining stops succeed, all ${total} drop-off(s) can be completed. The receiver sees a retry update.`;
  const returned = `Example: 25 minutes to reach the warehouse. ${completed} of ${total} drop-offs stay complete. The receiver sees a return update.`;
  const result = choice === 'retry' ? 'Selected: retry drop-off.' : choice === 'return' ?
    'Selected: return remaining cargo.' : 'Compare the example outcomes before choosing.';
  return {retry, returned, result};
}

const escape = value => String(value).replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char]);

export function buildReport({outcome, booking, stops, actions, updates, exercise, impact}) {
  const items = entries => entries.length ? `<ol>${entries.map(text => `<li>${escape(text)}</li>`).join('')}</ol>` : '<p>None recorded.</p>';
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>YYC practice session</title>
<style>body{font:16px system-ui;margin:2rem auto;padding:0 1.5rem;max-width:50rem;line-height:1.5;color:#1b3049}li{margin:.35rem 0}h2{margin-top:1.5rem}@media print{body{margin:0;padding:0}}</style></head>
<body><h1>YYC practice session</h1><p>Fictional shipment YYC-DEMO-01</p>
<p>${escape(outcome)}</p><p>${escape(booking)}</p>
<h2>Stop outcomes</h2>${items(stops)}
${exercise ? `<h2>Guided exercise</h2><p>${escape(exercise)}</p>` : ''}
${impact ? `<h2>Decision impact</h2><p>${escape(impact.result)}</p>${items([impact.retry, impact.returned])}` : ''}
<h2>Actions and decisions</h2>${items(actions)}
<h2>Receiver updates</h2>${items(updates)}</body></html>`;
}
