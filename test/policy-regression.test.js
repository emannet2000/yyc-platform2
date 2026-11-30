// Regression tests for bugs recently fixed in policy.js, plus property-style tests
// for recoveryAllowed and canAttempt. Pure functions — no database access.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {TRANSITIONS,RECOVERY_ACTIONS,recoveryAllowed,canAttempt} from '../shared/backend/modules/shipments/policy.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
const broker  = {id:'br1', role:'broker'};
const driver  = {id:'dr1', role:'driver'};
const store   = {id:'st1', role:'store'};          // owner-level (no store_permission set)
const storeOwner  = {id:'st1', role:'store', store_permission:'owner'};
const storeAdmin  = {id:'st1', role:'store', store_permission:'admin'};
const storeBooking = {id:'st1', role:'store', store_permission:'booking'};
const storeBilling = {id:'st1', role:'store', store_permission:'billing'};
const storeTracking = {id:'st1', role:'store', store_permission:'tracking'};

/** Build a minimal shipment object; `over` can override any field. */
const ship = (over = {}) => ({
  id: 'YYC-9001',
  store_id: 'st1',
  driver_id: 'dr1',
  offered_to: null,
  status: 'Assigned',
  cancel_requested: null,
  release_requested: null,
  ...over,
});

const PRE_DISPATCH = ['Awaiting quote', 'Quote ready', 'Ready to assign', 'Offered', 'Assigned'];
const ALL_STATUSES = Object.keys(TRANSITIONS);

// ---------------------------------------------------------------------------
// Regression tests for approve-cancel / reject-request
// ---------------------------------------------------------------------------

test('approve-cancel WITHOUT cancel_requested returns false (regression: previously returned true)', () => {
  for (const status of PRE_DISPATCH) {
    assert.equal(
      recoveryAllowed(broker, ship({status, cancel_requested: null}), 'approve-cancel'),
      false,
      `Expected false for status=${status} with no cancel_requested`
    );
  }
});

test('approve-cancel WITH cancel_requested returns true for broker in pre-dispatch states', () => {
  for (const status of PRE_DISPATCH) {
    assert.equal(
      recoveryAllowed(broker, ship({status, cancel_requested: 'Store requested cancel'}), 'approve-cancel'),
      true,
      `Expected true for status=${status} with cancel_requested set`
    );
  }
});

test('approve-cancel with cancel_requested but status=In transit (not in before) returns false', () => {
  assert.equal(
    recoveryAllowed(broker, ship({status:'In transit', cancel_requested:'Customer cancel'}), 'approve-cancel'),
    false
  );
});

test('approve-cancel as store owner returns false (only broker may approve)', () => {
  assert.equal(
    recoveryAllowed(storeOwner, ship({status:'Assigned', cancel_requested:'Need to cancel'}), 'approve-cancel'),
    false
  );
});

test('reject-request with cancel_requested returns true for broker', () => {
  assert.equal(
    recoveryAllowed(broker, ship({status:'Assigned', cancel_requested:'Customer change'}), 'reject-request'),
    true
  );
});

test('reject-request with release_requested returns true for broker', () => {
  assert.equal(
    recoveryAllowed(broker, ship({status:'Assigned', release_requested:'Driver request'}), 'reject-request'),
    true
  );
});

test('reject-request without cancel_requested or release_requested returns false', () => {
  assert.equal(
    recoveryAllowed(broker, ship({status:'Assigned', cancel_requested:null, release_requested:null}), 'reject-request'),
    false
  );
});

// ---------------------------------------------------------------------------
// Store permission level gating
// ---------------------------------------------------------------------------

test('store user with tracking permission: recoveryAllowed returns false for all actions', () => {
  for (const action of RECOVERY_ACTIONS) {
    assert.equal(
      recoveryAllowed(storeTracking, ship({status:'Assigned', cancel_requested:'x'}), action),
      false,
      `Expected false for tracking permission, action=${action}`
    );
  }
});

test('store user with billing permission: recoveryAllowed returns false for all actions', () => {
  for (const action of RECOVERY_ACTIONS) {
    assert.equal(
      recoveryAllowed(storeBilling, ship({status:'Assigned', cancel_requested:'x'}), action),
      false,
      `Expected false for billing permission, action=${action}`
    );
  }
});

test('store user with booking permission can do request-cancel and edit in allowed states', () => {
  // request-cancel: own store, correct status, no existing request
  assert.equal(
    recoveryAllowed(storeBooking, ship({status:'Assigned', cancel_requested:null}), 'request-cancel'),
    true,
    'booking store should be allowed to request-cancel on Assigned'
  );
  // edit: own store, pre-dispatch status
  assert.equal(
    recoveryAllowed(storeBooking, ship({status:'Awaiting quote'}), 'edit'),
    true,
    'booking store should be allowed to edit in pre-dispatch'
  );
});

// ---------------------------------------------------------------------------
// Property tests for driver role actions
// ---------------------------------------------------------------------------

const DRIVER_ALLOWED_ACTIONS = new Set(['request-release', 'fail-delivery', 'confirm-return']);

test('driver role can only perform: request-release, fail-delivery, confirm-return', () => {
  for (const status of ALL_STATUSES) {
    for (const action of RECOVERY_ACTIONS) {
      const s = ship({
        status,
        cancel_requested: 'x',
        release_requested: 'x',
      });
      const result = recoveryAllowed(driver, s, action);
      if (DRIVER_ALLOWED_ACTIONS.has(action)) {
        // These can legitimately be true in the right status; just verify no
        // action outside the allowed set ever returns true for a driver.
      } else {
        assert.equal(
          result,
          false,
          `driver should not be allowed action="${action}" (status=${status})`
        );
      }
    }
  }
});

test('broker cannot request-cancel for any status (that is store-only)', () => {
  for (const status of ALL_STATUSES) {
    assert.equal(
      recoveryAllowed(broker, ship({status, cancel_requested: null}), 'request-cancel'),
      false,
      `Broker must not be able to request-cancel at status=${status}`
    );
  }
});

const STORE_FORBIDDEN = [
  'withdraw', 'release', 'handover', 'retry-delivery', 'return',
  'confirm-return', 'approve-cancel', 'reject-request', 'reroute', 'approve-proof',
];

test('store cannot perform broker/driver-only recovery actions', () => {
  for (const status of ALL_STATUSES) {
    for (const action of STORE_FORBIDDEN) {
      // Test with owner (most privileged store user)
      assert.equal(
        recoveryAllowed(storeOwner, ship({status, cancel_requested:'x', release_requested:'x'}), action),
        false,
        `Store owner must not be allowed action="${action}" at status=${status}`
      );
    }
  }
});

// ---------------------------------------------------------------------------
// canAttempt with store permission levels
// ---------------------------------------------------------------------------

test('canAttempt: store with tracking permission returns false for cancel', () => {
  const s = ship({status:'Quote ready', driver_id:null});
  assert.equal(canAttempt(storeTracking, s, 'cancel'), false);
});

test('canAttempt: store with billing permission returns false for cancel', () => {
  const s = ship({status:'Quote ready', driver_id:null});
  assert.equal(canAttempt(storeBilling, s, 'cancel'), false);
});

test('canAttempt: store with booking permission returns true for cancel on Quote ready', () => {
  const s = ship({status:'Quote ready', driver_id:null});
  assert.equal(canAttempt(storeBooking, s, 'cancel'), true);
});
