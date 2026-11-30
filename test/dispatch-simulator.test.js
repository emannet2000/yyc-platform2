import assert from 'node:assert/strict';
import test from 'node:test';
import {
  acceptOffer, advanceClock, completeStop, evaluate, handoff, newShift, offerJob,
  reportGps, resequence, routeProjection, shipmentRisk,
} from '../shared/simulator/dispatch-model.js';

function assign(shift, shipment, truck) {
  assert.equal(offerJob(shift, shipment, truck), undefined);
  assert.equal(acceptOffer(shift, shipment), undefined);
}

function reachStop(shift, shipment) {
  const remaining = shipment.leg.arrival - shift.minute;
  if (remaining > 0) assert.equal(advanceClock(shift, remaining), undefined);
  assert.equal(completeStop(shift, shipment), undefined);
}

test('dispatches three shipments over two trucks and protects the clinic deadline', () => {
  const shift = newShift();
  const [clinic, retail, fixtures] = shift.shipments;
  const [truckA, truckB] = shift.trucks;
  assert.match(offerJob(shift, fixtures, truckA), /capacity/);
  assign(shift, clinic, truckA);
  assign(shift, fixtures, truckB);
  assert.match(offerJob(shift, retail, truckA), /available/);
  assert.match(completeStop(shift, clinic), /planned arrival/);
  reachStop(shift, clinic);

  assert.equal(shipmentRisk(shift, retail), 'Projected late');
  const proposed = [...retail.order].reverse();
  const original = routeProjection(shift, retail);
  const preview = routeProjection(shift, retail, proposed);
  assert.equal(original.find(entry => entry.stop.id === 'annex').late, true);
  assert.equal(preview[0].stop.id, 'annex');
  assert.equal(preview[0].late, false);
  assert.equal(resequence(shift, retail, proposed), undefined);
  assert.equal(shipmentRisk(shift, retail), 'On track');
  assign(shift, retail, truckA);
  assert.equal(retail.leg.arrival, preview[0].arrival);
  reachStop(shift, retail);
  assert.match(resequence(shift, retail, proposed), /changed/);
  reachStop(shift, fixtures);
  reachStop(shift, retail);
  assert.ok(evaluate(shift).every(([, met]) => met));
  assert.ok(shift.trucks.every(truck => truck.shipmentId === null));
});

test('clock expires offers, marks stale GPS and missed windows, and keeps a timed handoff log', () => {
  const shift = newShift('recovery');
  const [clinic, retail, fixtures] = shift.shipments;
  const [truckA, truckB] = shift.trucks;
  assert.equal(offerJob(shift, clinic, truckA), undefined);
  assert.equal(advanceClock(shift, 10), undefined);
  assert.equal(clinic.status, 'ready');
  assert.equal(truckA.shipmentId, null);
  assert.match(acceptOffer(shift, clinic), /active offer/);
  assign(shift, clinic, truckA);
  const lastFix = {...truckA.gps};
  advanceClock(shift, 10);
  assert.equal(truckA.stale, false);
  advanceClock(shift, 1);
  assert.equal(truckA.stale, true);
  assert.deepEqual(truckA.gps, lastFix);
  assert.equal(shipmentRisk(shift, clinic), 'Window missed');
  assert.equal(handoff(shift, 'Evening broker'), undefined);
  assert.equal(shift.broker, 'Evening broker');
  assert.equal(reportGps(shift, truckA), undefined);
  assert.equal(truckA.gps.minute, shift.minute);
  assert.equal(truckA.stale, false);
  assert.equal(completeStop(shift, clinic), undefined);
  assert.equal(shipmentRisk(shift, clinic), 'Delivered late');

  assign(shift, retail, truckA);
  assign(shift, fixtures, truckB);
  reachStop(shift, retail);
  reachStop(shift, fixtures);
  reachStop(shift, retail);
  assert.ok(evaluate(shift).every(([, met]) => met));
  assert.ok(shift.events.every((event, index) => !index || event.minute >= shift.events[index - 1].minute));
});
