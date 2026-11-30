const offerMinutes = 10;
const freshMinutes = 10;
export const depot = {name: 'Demo warehouse', x: 0, y: 0};

export const exercises = {
  priority: {
    title: 'Protect the tight delivery window',
    goal: 'Finish all three shipments and deliver Clinic supplies by 9:20 AM. Keep every truck within its capacity.',
  },
  recovery: {
    title: 'Recover an expired offer and stale GPS',
    goal: 'Let an offer expire and reassign that shipment. Let a truck’s GPS go stale, post a new update, then finish all three shipments.',
  },
};

const shipmentSpecs = [
  {id: 'D-101', cargo: 'Clinic supplies', weight: 700, stops: [{id: 'clinic', name: 'Demo clinic', x: 3, y: 1, opens: 540, closes: 560}]},
  {id: 'D-102', cargo: 'Retail cartons', weight: 850, stops: [
    {id: 'market', name: 'Demo market', x: 7, y: 4, opens: 540, closes: 610},
    {id: 'annex', name: 'Demo annex', x: 2, y: 4, opens: 540, closes: 570},
  ]},
  {id: 'D-103', cargo: 'Warehouse fixtures', weight: 1800, stops: [
    {id: 'warehouse', name: 'South demo warehouse', x: 8, y: -2, opens: 550, closes: 620},
  ]},
];

export const capacity = [{id: 'A', name: 'Truck A', kg: 1000}, {id: 'B', name: 'Truck B', kg: 2200}];

export function newShift(exercise = 'priority') {
  return {
    version: 1, exercise, minute: 540, broker: 'Opening broker',
    shipments: shipmentSpecs.map(spec => ({
      ...spec, status: 'ready', truck: null, order: spec.stops.map(stop => stop.id),
      stops: spec.stops.map(stop => ({...stop, completed: null, missed: false})),
      location: depot, leg: null, offerUntil: null, expired: false, reoffered: false,
    })),
    trucks: capacity.map(truck => ({...truck, shipmentId: null, gps: null, stale: false})),
    events: [{minute: 540, type: 'shift', text: 'Opening broker started the shift.'}],
  };
}

export function formatClock(minute) {
  const hour = Math.floor(minute / 60) % 24;
  return `${hour % 12 || 12}:${String(minute % 60).padStart(2, '0')} ${hour < 12 ? 'AM' : 'PM'}`;
}

const duration = (from, to) => Math.max(5, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) * 2.75));
const stopById = (shipment, id) => shipment.stops.find(stop => stop.id === id);
const emit = (shift, type, text, minute = shift.minute) => shift.events.push({minute, type, text});

export function routeProjection(shift, shipment, order = shipment.order) {
  let origin = shipment.location;
  let minute = shift.minute;
  if (shipment.status === 'ready') {
    const eligible = shift.trucks.filter(truck => truck.kg >= shipment.weight);
    const soonest = Math.min(...eligible.map(truck => truckAvailableAt(shift, truck)));
    minute = Math.max(minute, soonest);
  }
  return order.map((id, index) => {
    const stop = stopById(shipment, id);
    const arrival = index === 0 && shipment.leg?.target === id
      ? Math.max(shift.minute, shipment.leg.arrival)
      : Math.max(minute + duration(origin, stop), stop.opens);
    origin = stop;
    minute = arrival;
    return {stop, arrival, late: arrival > stop.closes};
  });
}

function truckAvailableAt(shift, truck) {
  if (!truck.shipmentId) return shift.minute;
  const reserved = shift.shipments.find(shipment => shipment.id === truck.shipmentId);
  if (reserved.status === 'offered') {
    const accepted = routeProjection(shift, reserved).at(-1)?.arrival ?? shift.minute;
    return Math.max(accepted, reserved.offerUntil);
  }
  return routeProjection(shift, reserved).at(-1)?.arrival ?? shift.minute;
}

function beginLeg(shift, shipment) {
  const target = stopById(shipment, shipment.order[0]);
  shipment.leg = target ? {
    target: target.id, departure: shift.minute,
    arrival: Math.max(shift.minute + duration(shipment.location, target), target.opens),
  } : null;
}

function release(truck, shipment) {
  truck.shipmentId = null;
  truck.gps = null;
  truck.stale = false;
  shipment.offerUntil = null;
}

export function offerJob(shift, shipment, truck) {
  if (shipment.status !== 'ready') return 'Only a shipment ready for dispatch can be offered.';
  if (!truck || truck.shipmentId || truck.kg < shipment.weight) return 'Choose an available truck with enough capacity.';
  shipment.status = 'offered';
  shipment.truck = truck.id;
  shipment.offerUntil = shift.minute + offerMinutes;
  truck.shipmentId = shipment.id;
  if (shipment.expired) shipment.reoffered = true;
  emit(shift, 'dispatch', `${shipment.id} offered to ${truck.name}. Offer expires at ${formatClock(shipment.offerUntil)}.`);
}

export function acceptOffer(shift, shipment) {
  if (shipment.status !== 'offered' || shipment.offerUntil <= shift.minute) return 'This shipment needs an active offer.';
  const truck = shift.trucks.find(candidate => candidate.id === shipment.truck);
  shipment.status = 'assigned';
  shipment.offerUntil = null;
  beginLeg(shift, shipment);
  truck.gps = {...shipment.location, minute: shift.minute};
  emit(shift, 'dispatch', `${truck.name} accepted ${shipment.id} and departed the demo warehouse.`);
}

export function advanceClock(shift, minutes) {
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 60) return 'Choose a clock advance from 1 to 60 minutes.';
  const previous = shift.minute;
  const next = previous + minutes;
  const due = [];
  for (const shipment of shift.shipments) {
    if (shipment.status === 'offered' && shipment.offerUntil <= next) {
      due.push({minute: shipment.offerUntil, run: minute => {
        const truck = shift.trucks.find(candidate => candidate.id === shipment.truck);
        release(truck, shipment);
        shipment.truck = null;
        shipment.status = 'ready';
        shipment.expired = true;
        emit(shift, 'dispatch', `${shipment.id} offer expired. ${truck.name} is available again.`, minute);
      }});
    }
    for (const stop of shipment.stops) {
      if (stop.completed !== null || stop.missed || stop.closes >= next) continue;
      due.push({minute: Math.max(previous, stop.closes + 1), run: minute => {
        stop.missed = true;
        emit(shift, 'window', `${shipment.id} missed the delivery window at ${stop.name}.`, minute);
      }});
    }
  }
  for (const truck of shift.trucks) {
    if (!truck.gps || truck.stale || truck.gps.minute + freshMinutes >= next) continue;
    due.push({minute: truck.gps.minute + freshMinutes + 1, run: minute => {
      truck.stale = true;
      emit(shift, 'gps', `${truck.name} GPS went stale. Last update was at ${formatClock(truck.gps.minute)}.`, minute);
    }});
  }
  due.sort((a, b) => a.minute - b.minute).forEach(event => event.run(event.minute));
  shift.minute = next;
  emit(shift, 'clock', `Advanced the simulation by ${minutes} minutes.`);
}

export function reportGps(shift, truck) {
  if (!truck?.gps || !truck.shipmentId) return 'Only a truck on an accepted job can report GPS.';
  const shipment = shift.shipments.find(candidate => candidate.id === truck.shipmentId);
  const target = stopById(shipment, shipment.leg.target);
  const origin = shipment.location;
  const total = shipment.leg.arrival - shipment.leg.departure;
  const ratio = Math.max(0, Math.min(1, (shift.minute - shipment.leg.departure) / total));
  truck.gps = {
    x: origin.x + (target.x - origin.x) * ratio,
    y: origin.y + (target.y - origin.y) * ratio,
    name: ratio === 1 ? target.name : ratio === 0 ? origin.name : `Between ${origin.name} and ${target.name}`,
    minute: shift.minute,
  };
  emit(shift, 'gps', `${truck.name} posted ${truck.stale ? 'a recovery update' : 'a fresh GPS update'}: ${truck.gps.name}.`);
  if (truck.stale) shift.recoveredGps = true;
  truck.stale = false;
}

export function completeStop(shift, shipment) {
  if (shipment.status !== 'assigned') return 'Accept an offer before completing a stop.';
  if (shift.minute < shipment.leg.arrival) return `Advance to the planned arrival at ${formatClock(shipment.leg.arrival)}.`;
  const stop = stopById(shipment, shipment.order.shift());
  stop.completed = shift.minute;
  shipment.location = stop;
  const truck = shift.trucks.find(candidate => candidate.id === shipment.truck);
  emit(shift, 'delivery', `${shipment.id} completed ${stop.name}${shift.minute > stop.closes ? ' after its delivery window' : ' on time'}.`);
  if (shipment.order.length) {
    beginLeg(shift, shipment);
  } else {
    shipment.status = 'delivered';
    shipment.leg = null;
    release(truck, shipment);
    emit(shift, 'dispatch', `${shipment.id} delivered. ${truck.name} is available again.`);
  }
}

export function resequence(shift, shipment, order) {
  if (!['ready', 'offered', 'assigned'].includes(shipment.status) || order.length !== shipment.order.length ||
    new Set(order).size !== order.length || !order.every(id => shipment.order.includes(id))) {
    return 'The route changed. Preview the remaining stops again.';
  }
  const firstChanged = shipment.order[0] !== order[0];
  shipment.order = [...order];
  if (firstChanged && shipment.status === 'assigned') beginLeg(shift, shipment);
  emit(shift, 'route', `${shipment.id} stop order updated to ${order.map(id => stopById(shipment, id).name).join(' → ')}.`);
}

export function handoff(shift, broker) {
  if (!broker) return 'Enter an incoming broker name.';
  const prior = shift.broker;
  shift.broker = broker;
  emit(shift, 'shift', `${broker} took over from ${prior}.`);
}

export function shipmentRisk(shift, shipment) {
  if (shipment.status === 'delivered') return shipment.stops.some(stop => stop.missed) ? 'Delivered late' : 'Delivered on time';
  if (shipment.stops.some(stop => stop.missed && stop.completed === null)) return 'Window missed';
  if (routeProjection(shift, shipment).some(stop => stop.late)) return 'Projected late';
  return 'On track';
}

export function nextAction(shift, shipment) {
  if (shipment.status === 'delivered') return 'Complete';
  if (shipment.status === 'ready') {
    return shift.trucks.some(truck => !truck.shipmentId && truck.kg >= shipment.weight)
      ? 'Offer to an eligible truck' : 'Wait for an eligible truck';
  }
  if (shipment.status === 'offered') return `Accept before ${formatClock(shipment.offerUntil)}`;
  const truck = shift.trucks.find(candidate => candidate.id === shipment.truck);
  if (truck.stale) return 'Request fresh GPS';
  if (shift.minute >= shipment.leg.arrival) return 'Complete the current stop';
  return `Next stop at ${formatClock(shipment.leg.arrival)}`;
}

export function evaluate(shift) {
  const complete = shift.shipments.every(shipment => shipment.status === 'delivered');
  if (shift.exercise === 'recovery') {
    return [
      ['An offer expired and the shipment was offered again', shift.shipments.some(shipment => shipment.reoffered)],
      ['A stale GPS signal recovered', Boolean(shift.recoveredGps)],
      ['All three shipments delivered', complete],
    ];
  }
  const clinic = shift.shipments[0].stops[0];
  return [
    ['Clinic supplies delivered by 9:20 AM', clinic.completed !== null && clinic.completed <= clinic.closes],
    ['All three shipments delivered', complete],
    ['Every assignment within truck capacity', shift.shipments.some(shipment => shipment.truck) &&
      shift.shipments.every(shipment => !shipment.truck ||
        shift.trucks.find(truck => truck.id === shipment.truck).kg >= shipment.weight)],
  ];
}
