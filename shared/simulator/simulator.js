const windowStart = 13 * 60 + 30;
const windowEnd = 14 * 60;

const departure = [
  {status: 'Awaiting quote', detail: 'The store has submitted a delivery request.'},
  {status: 'Quote ready', detail: 'The broker has sent a quote to the store.'},
  {status: 'Ready to assign', detail: 'The store has accepted the quote.'},
  {status: 'Offered', detail: 'The broker has offered the job to a driver.'},
  {status: 'Assigned', detail: 'The driver has accepted the job and reached the pickup.', point: 0},
  {status: 'In transit', detail: 'The driver has picked up the shipment.', point: 0, eta: 18, time: windowStart, milestone: 'Pickup confirmed'},
  {status: 'In transit', detail: 'The truck has left the warehouse.', point: 1, eta: 12, time: windowStart + 6},
];
const approach = {status: 'In transit', detail: 'The truck is approaching the storefront.', point: 2, eta: 5, time: windowEnd - 17};
const delivered = {status: 'Delivered', detail: 'The driver has handed the shipment to the receiver.', point: 3, milestone: 'Delivery complete'};

const delay = {
  status: 'In transit',
  detail: 'Traffic has stalled the truck. The estimated time to delivery has increased.',
  point: 1,
  eta: 24,
  milestone: 'Traffic delay',
  time: windowEnd - 21,
};
const cleared = {...approach, time: windowEnd + 2,
  detail: 'Traffic has cleared and the truck is nearing the storefront.'};
const missed = {
  status: 'Delivery attempt missed',
  detail: 'The truck reached the storefront, but nobody was available to receive the shipment.',
  point: 3,
  decision: true,
  milestone: 'Missed drop-off decision',
};
const outcomes = {
  retry: [
    {status: 'Retry scheduled', detail: 'The receiver confirms they can meet the driver at the storefront.', point: 3},
    delivered,
  ],
  return: [
    {status: 'Returning to warehouse', detail: 'The driver is taking the shipment back to pickup.', point: 2, returning: true},
    {status: 'Returned to warehouse', detail: 'The warehouse has accepted the shipment back.', point: 0, returning: true},
  ],
};

const signalLost = {
  status: 'GPS signal lost',
  detail: 'The truck stopped reporting its location. The map holds the last known position.',
  point: 1,
  signalLost: true,
  milestone: 'GPS outage',
};
const signalRestored = {
  ...approach,
  milestone: 'GPS restored',
  detail: 'GPS is back. The map shows the latest position and the ETA has been recalculated.',
};

const firstStop = 'Demo Market';
const lastStop = 'Demo Storefront';
const firstDropOff = {
  status: 'In transit',
  detail: 'The driver completed the first drop-off and is heading to the second stop.',
  point: 2,
  eta: 7,
  time: windowEnd - 12,
  completedStops: 1,
  milestone: 'First drop-off complete',
};
const multiDelivered = {
  ...delivered,
  detail: 'The driver completed the second drop-off. Both stops are delivered.',
  completedStops: 2,
  milestone: 'Second drop-off complete',
};

const scenarios = {
  standard: [...departure, approach, delivered],
  delayed: [...departure, delay, cleared, delivered],
  missed: [...departure, approach, missed],
  signal: [...departure, signalLost, signalRestored, delivered],
  multi: [...departure, {...approach, detail: 'The truck is approaching the first drop-off at Demo Market.'},
    firstDropOff, multiDelivered],
};

const scenario = document.querySelector('#scenario');
const speed = document.querySelector('#speed');
const milestone = document.querySelector('#milestone');
const stops = document.querySelector('#stops');
const routeLabel = document.querySelector('#route-label');
const scenarioLink = document.querySelector('#scenario-link');
const copyLink = document.querySelector('#copy-link');
const shareStatus = document.querySelector('#share-status');
const timeline = document.querySelector('#timeline');
const messages = document.querySelector('#messages');
const receiverHeading = document.querySelector('#receiver-heading');
const emptyMessages = document.querySelector('#messages-empty');
const back = document.querySelector('#back');
const decision = document.querySelector('#decision');
const retry = document.querySelector('#retry');
const returnToWarehouse = document.querySelector('#return');
const status = document.querySelector('#status');
const detail = document.querySelector('#detail');
const eta = document.querySelector('#eta');
const play = document.querySelector('#play');
const step = document.querySelector('#step');
const reset = document.querySelector('#reset');
const canvas = document.querySelector('#route');
const ctx = canvas.getContext('2d');
const requestedScenario = new URL(location.href).searchParams.get('scenario');
if (Object.hasOwn(scenarios, requestedScenario)) scenario.value = requestedScenario;
let stages = scenarios[scenario.value];

const route = [[100, 238], [315, 180], [485, 205], [700, 90]];
let stage = 0;
let furthestStage = 0;
let timer = null;

function drawRoute({point, returning, signalLost}) {
  ctx.fillStyle = '#edf2f8';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 12;

  const drawLine = (points, color) => {
    ctx.beginPath();
    ctx.moveTo(...points[0]);
    for (const [x, y] of points.slice(1)) ctx.lineTo(x, y);
    ctx.strokeStyle = color;
    ctx.stroke();
  };

  drawLine(route, '#a3b7cb');
  if (returning) {
    drawLine(route, '#397156');
    drawLine(route.slice(point), '#a15c1c');
  } else if (point > 0) {
    drawLine(route.slice(0, point + 1), '#397156');
  }

  const marker = (index, label, offset) => {
    const [x, y] = route[index];
    ctx.beginPath();
    ctx.arc(x, y, 12, 0, 2 * Math.PI);
    ctx.fillStyle = '#1d3f68';
    ctx.fill();
    ctx.font = '600 28px system-ui';
    ctx.textAlign = 'center';
    ctx.fillText(label, x, y + offset);
  };

  marker(0, 'Pickup', 54);
  const multiStop = scenario.value === 'multi';
  if (multiStop) marker(2, 'Stop 1', 54);
  marker(route.length - 1, multiStop ? 'Stop 2' : 'Drop-off', -33);
  if (point !== undefined) {
    const [x, y] = route[point];
    ctx.beginPath();
    ctx.arc(x, y, 16, 0, 2 * Math.PI);
    ctx.fillStyle = signalLost ? '#52647a' : returning ? '#a15c1c' : '#397156';
    ctx.fill();
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 4;
    ctx.stroke();
  }
}

function formatTime(minutes) {
  const hour = Math.floor(minutes / 60);
  return `${hour % 12 || 12}:${String(minutes % 60).padStart(2, '0')} ${hour < 12 ? 'AM' : 'PM'}`;
}

document.querySelector('#delivery-window').textContent =
  `Delivery window · ${formatTime(windowStart)} to ${formatTime(windowEnd)}`;

function renderMessages(history) {
  const previews = new Map();
  for (const {time, eta} of history) {
    if (eta === undefined) continue;
    if (!previews.has('Pickup confirmed')) {
      previews.set('Pickup confirmed', {time, text: 'Your shipment has been picked up and is on its way.'});
    }
    if (time + eta > windowEnd && !previews.has('Delivery delayed')) {
      previews.set('Delivery delayed', {time, text: `Your delivery is now expected around ${formatTime(time + eta)}.`});
    }
    if (eta <= 15 && !previews.has('Driver arriving soon')) {
      previews.set('Driver arriving soon', {time, text: `The truck is about ${eta} minutes away.`});
    }
  }

  messages.hidden = previews.size === 0;
  emptyMessages.hidden = previews.size > 0;
  messages.replaceChildren(...Array.from(previews, ([title, {time, text}]) => {
    const item = document.createElement('li');
    const heading = document.createElement('strong');
    const at = document.createElement('small');
    const body = document.createElement('p');
    heading.textContent = title;
    at.textContent = formatTime(time);
    body.textContent = text;
    item.append(heading, at, body);
    return item;
  }));
}

function updateMilestones() {
  const placeholder = document.createElement('option');
  placeholder.textContent = 'Choose a milestone';
  placeholder.value = '';
  const options = scenarios[scenario.value].flatMap(({milestone}, index) => {
    if (!milestone) return [];
    const option = document.createElement('option');
    option.textContent = milestone;
    option.value = String(index);
    return [option];
  });
  milestone.replaceChildren(placeholder, ...options);
  milestone.value = '';
}

function render() {
  const current = stages[stage];
  const awaitingChoice = Boolean(current.decision);
  const complete = stage === stages.length - 1 && !awaitingChoice;
  const history = stages.slice(0, stage + 1);
  status.textContent = current.status;
  detail.textContent = current.detail;
  const multiStop = scenario.value === 'multi';
  const completedStops = current.completedStops ?? 0;
  const nextStop = completedStops === 0 ? firstStop : lastStop;
  receiverHeading.textContent = multiStop ? 'Receiver previews · Demo Market' : 'Receiver message previews';
  routeLabel.textContent = multiStop ? 'Demo warehouse → Demo Market → Demo Storefront' : 'Demo warehouse → Demo storefront';
  stops.hidden = !multiStop;
  stops.textContent = multiStop ? `${completedStops} of 2 drop-offs complete` : '';
  eta.hidden = current.eta === undefined && !current.signalLost;
  eta.textContent = current.signalLost ? 'ETA unavailable while GPS is offline.' :
    eta.hidden ? '' : `${multiStop ? 'ETA to ' + nextStop : 'Demo ETA'} · ${current.eta} min (around ${formatTime(current.time + current.eta)})`;
  play.textContent = complete ? 'Replay demo' : timer === null ? 'Play demo' : 'Pause';
  decision.hidden = !awaitingChoice;
  play.disabled = awaitingChoice;
  back.disabled = stage === 0 || timer !== null;
  const focusedStep = timeline.contains(document.activeElement) ? document.activeElement.dataset.step : undefined;
  timeline.replaceChildren(...stages.slice(0, furthestStage + 1).map(({status, detail}, index) => {
    const entry = document.createElement('li');
    const button = document.createElement('button');
    const label = document.createElement('strong');
    button.type = 'button';
    button.dataset.step = String(index);
    button.className = 'timeline-step';
    label.textContent = status;
    button.append(label, ' · ' + detail);
    if (index === stage) button.setAttribute('aria-current', 'step');
    entry.append(button);
    return entry;
  }));
  if (focusedStep !== undefined) timeline.querySelector(`[data-step="${focusedStep}"]`)?.focus();
  step.disabled = complete || awaitingChoice || timer !== null;
  renderMessages(multiStop ? history.filter(event => !event.completedStops) : history);
  drawRoute(current);
}

function pause() {
  clearInterval(timer);
  timer = null;
}

function startTimer() {
  timer = setInterval(() => advance(document.activeElement === play), Number(speed.value));
}

function updateScenarioLink() {
  const url = new URL(location.pathname, location.origin);
  url.searchParams.set('scenario', scenario.value);
  scenarioLink.value = url.href;
  shareStatus.textContent = '';
}

copyLink.addEventListener('click', async () => {
  const link = scenarioLink.value;
  try {
    await navigator.clipboard.writeText(link);
    if (scenarioLink.value === link) shareStatus.textContent = 'Scenario link copied.';
  } catch {
    scenarioLink.focus();
    scenarioLink.select();
    shareStatus.textContent = 'Copy the selected link.';
  }
});

function advance(moveFocus = false) {
  stage += 1;
  furthestStage = Math.max(furthestStage, stage);
  const awaitingChoice = stages[stage].decision;
  if (awaitingChoice || stage === stages.length - 1) pause();
  render();
  if (awaitingChoice && moveFocus) retry.focus();
}

play.addEventListener('click', () => {
  if (timer === null) {
    if (stage === stages.length - 1) {
      stages = scenarios[scenario.value];
      stage = 0;
      furthestStage = 0;
    }
    startTimer();
  } else {
    pause();
  }
  render();
});

back.addEventListener('click', () => {
  stage -= 1;
  render();
});

step.addEventListener('click', () => advance(true));

function choose(outcome) {
  furthestStage = stage;
  stages = [...stages.slice(0, stage + 1), ...outcomes[outcome]];
  advance();
  step.focus();
}

retry.addEventListener('click', () => choose('retry'));
returnToWarehouse.addEventListener('click', () => choose('return'));

function resetDemo() {
  pause();
  stages = scenarios[scenario.value];
  stage = 0;
  furthestStage = 0;
  render();
}

timeline.addEventListener('click', event => {
  const button = event.target.closest('[data-step]');
  if (!button) return;
  pause();
  stage = Number(button.dataset.step);
  render();
  timeline.querySelector(`[data-step="${stage}"]`)?.focus();
});

milestone.addEventListener('change', () => {
  if (milestone.value === '') return;
  pause();
  stage = Number(milestone.value);
  furthestStage = Math.max(furthestStage, stage);
  milestone.value = '';
  render();
});

reset.addEventListener('click', resetDemo);
scenario.addEventListener('change', () => {
  resetDemo();
  updateMilestones();
  updateScenarioLink();
  const url = new URL(location.href);
  url.searchParams.set('scenario', scenario.value);
  history.replaceState(history.state, '', url);
});

speed.addEventListener('change', () => {
  if (timer === null) return;
  pause();
  startTimer();
});

updateScenarioLink();
updateMilestones();
render();
