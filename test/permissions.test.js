// Tests for storeAccess() and storeAdmin() — pure functions, no DB needed.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {storeAccess, storeAdmin} from '../shared/backend/modules/accounts/permissions.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
const actor = (store_permission) => ({role: 'store', store_permission});
const owner    = actor('owner');
const admin    = actor('admin');
const noPerms  = {role: 'store'};          // no store_permission → treated as owner
const booking  = actor('booking');
const tracking = actor('tracking');
const billing  = actor('billing');

// Non-store roles are always allowed through (they have their own guards).
const broker = {role: 'broker'};
const driver = {role: 'driver'};

// ---------------------------------------------------------------------------
// 1. Owner / admin / no-permission get full access
// ---------------------------------------------------------------------------
test('owner gets full access on any path and method', () => {
  assert.ok(storeAccess(owner,  'GET',    '/api/shipments'));
  assert.ok(storeAccess(owner,  'POST',   '/api/shipments'));
  assert.ok(storeAccess(owner,  'DELETE', '/api/customer-team/1'));
  assert.ok(storeAccess(owner,  'POST',   '/api/integrations/webhook'));
  assert.ok(storeAccess(owner,  'GET',    '/api/invoices'));
  assert.ok(storeAccess(owner,  'GET',    '/api/tracking/fleet'));
});

test('admin gets full access on any path and method', () => {
  assert.ok(storeAccess(admin,  'GET',    '/api/shipments'));
  assert.ok(storeAccess(admin,  'POST',   '/api/shipments'));
  assert.ok(storeAccess(admin,  'DELETE', '/api/customer-team/1'));
  assert.ok(storeAccess(admin,  'POST',   '/api/integrations/webhook'));
  assert.ok(storeAccess(admin,  'GET',    '/api/invoices'));
  assert.ok(storeAccess(admin,  'GET',    '/api/tracking/fleet'));
});

test('store actor with no store_permission treated as owner — full access', () => {
  assert.ok(storeAccess(noPerms, 'GET',    '/api/shipments'));
  assert.ok(storeAccess(noPerms, 'POST',   '/api/shipments'));
  assert.ok(storeAccess(noPerms, 'DELETE', '/api/customer-team/1'));
  assert.ok(storeAccess(noPerms, 'POST',   '/api/integrations/webhook'));
  assert.ok(storeAccess(noPerms, 'GET',    '/api/invoices'));
});

test('non-store roles bypass the check entirely', () => {
  assert.ok(storeAccess(broker, 'GET',  '/api/shipments'));
  assert.ok(storeAccess(broker, 'POST', '/api/integrations/webhook'));
  assert.ok(storeAccess(driver, 'GET',  '/api/tracking/fleet'));
  assert.ok(storeAccess(driver, 'POST', '/api/customer-team/1'));
});

// ---------------------------------------------------------------------------
// 2. Universal allows — every restricted role
// ---------------------------------------------------------------------------
const restrictedActors = [booking, tracking, billing];

test('auth / me / notifications / map-config / health always allowed for all roles', () => {
  const universalPaths = [
    '/api/auth/login',
    '/api/me',
    '/api/notifications',
    '/api/map-config',
    '/api/health',
  ];
  for (const a of restrictedActors) {
    for (const p of universalPaths) {
      assert.ok(storeAccess(a, 'GET',  p), `${a.store_permission} GET ${p}`);
      assert.ok(storeAccess(a, 'POST', p), `${a.store_permission} POST ${p}`);
    }
  }
});

test('delivery-views always allowed for all roles', () => {
  for (const a of restrictedActors) {
    assert.ok(storeAccess(a, 'GET',  '/api/delivery-views'), a.store_permission);
    assert.ok(storeAccess(a, 'POST', '/api/delivery-views/123'), a.store_permission);
  }
});

test('live GET allowed for all roles, but POST is blocked for tracking/billing', () => {
  for (const a of restrictedActors) {
    assert.ok(storeAccess(a, 'GET',  '/api/live'), `GET live for ${a.store_permission}`);
  }
  assert.ok(!storeAccess(tracking, 'POST', '/api/live'));
  assert.ok(!storeAccess(billing,  'POST', '/api/live'));
  // booking can POST live (falls through to the booking catch-all at end)
  assert.ok(storeAccess(booking, 'POST', '/api/live'));
});

// ---------------------------------------------------------------------------
// 3. Booking permission — allowed paths
// ---------------------------------------------------------------------------
test('booking: can GET shipments', () => {
  assert.ok(storeAccess(booking, 'GET',  '/api/shipments'));
  assert.ok(storeAccess(booking, 'GET',  '/api/shipments/YYC-1001'));
});

test('booking: can POST shipments (create a booking)', () => {
  assert.ok(storeAccess(booking, 'POST', '/api/shipments'));
});

test('booking: can manage templates', () => {
  assert.ok(storeAccess(booking, 'GET',  '/api/templates'));
  assert.ok(storeAccess(booking, 'POST', '/api/templates'));
  assert.ok(storeAccess(booking, 'DELETE', '/api/templates/1'));
});

test('booking: can see locations', () => {
  assert.ok(storeAccess(booking, 'GET',  '/api/locations'));
  assert.ok(storeAccess(booking, 'POST', '/api/locations'));
});

test('booking: blocked from customer-team', () => {
  assert.ok(!storeAccess(booking, 'GET',  '/api/customer-team'));
  assert.ok(!storeAccess(booking, 'POST', '/api/customer-team'));
});

test('booking: blocked from integrations', () => {
  assert.ok(!storeAccess(booking, 'GET',  '/api/integrations'));
  assert.ok(!storeAccess(booking, 'POST', '/api/integrations/webhook'));
});

test('booking: blocked from invoices and money', () => {
  assert.ok(!storeAccess(booking, 'GET', '/api/invoices'));
  assert.ok(!storeAccess(booking, 'GET', '/api/money'));
});

test('booking: blocked from claims', () => {
  assert.ok(!storeAccess(booking, 'GET',  '/api/claims'));
  assert.ok(!storeAccess(booking, 'POST', '/api/claims'));
});

// ---------------------------------------------------------------------------
// 4. Tracking permission — allowed paths
// ---------------------------------------------------------------------------
test('tracking: can GET shipments', () => {
  assert.ok(storeAccess(tracking, 'GET', '/api/shipments'));
  assert.ok(storeAccess(tracking, 'GET', '/api/shipments/YYC-1001'));
});

test('tracking: cannot POST shipments', () => {
  assert.ok(!storeAccess(tracking, 'POST', '/api/shipments'));
});

test('tracking: can GET events, issues, ratings, stops, documents', () => {
  for (const seg of ['events', 'issues', 'ratings', 'stops', 'documents']) {
    assert.ok(storeAccess(tracking, 'GET', `/api/${seg}/123`), seg);
  }
});

test('tracking: cannot POST events/stops', () => {
  assert.ok(!storeAccess(tracking, 'POST', '/api/events/123'));
  assert.ok(!storeAccess(tracking, 'POST', '/api/stops/123'));
});

test('tracking: can mark messages read (POST .../messages/read and .../messages)', () => {
  assert.ok(storeAccess(tracking, 'POST', '/api/shipments/YYC-1001/messages/read'));
  assert.ok(storeAccess(tracking, 'POST', '/api/shipments/YYC-1001/messages'));
});

test('tracking: can see locations', () => {
  assert.ok(storeAccess(tracking, 'GET',  '/api/locations'));
  assert.ok(storeAccess(tracking, 'POST', '/api/locations'));
});

test('tracking: blocked from customer-team', () => {
  assert.ok(!storeAccess(tracking, 'GET',  '/api/customer-team'));
  assert.ok(!storeAccess(tracking, 'POST', '/api/customer-team'));
});

test('tracking: blocked from integrations', () => {
  assert.ok(!storeAccess(tracking, 'GET',  '/api/integrations'));
  assert.ok(!storeAccess(tracking, 'POST', '/api/integrations/webhook'));
});

test('tracking: blocked from invoices and money', () => {
  assert.ok(!storeAccess(tracking, 'GET', '/api/invoices'));
  assert.ok(!storeAccess(tracking, 'GET', '/api/money'));
});

test('tracking: blocked from templates', () => {
  assert.ok(!storeAccess(tracking, 'GET',  '/api/templates'));
  assert.ok(!storeAccess(tracking, 'POST', '/api/templates'));
});

// ---------------------------------------------------------------------------
// 5. Billing permission — allowed paths
// ---------------------------------------------------------------------------
test('billing: can GET shipments list and detail', () => {
  assert.ok(storeAccess(billing, 'GET', '/api/shipments'));
  assert.ok(storeAccess(billing, 'GET', '/api/shipments/YYC-1001'));
});

test('billing: cannot POST to shipments', () => {
  assert.ok(!storeAccess(billing, 'POST', '/api/shipments'));
});

test('billing: can access invoices and money', () => {
  assert.ok(storeAccess(billing, 'GET',  '/api/invoices'));
  assert.ok(storeAccess(billing, 'POST', '/api/invoices'));
  assert.ok(storeAccess(billing, 'GET',  '/api/money'));
  assert.ok(storeAccess(billing, 'POST', '/api/money'));
});

test('billing: can access claims', () => {
  assert.ok(storeAccess(billing, 'GET',  '/api/claims'));
  assert.ok(storeAccess(billing, 'POST', '/api/claims'));
});

test('billing: can GET events, issues, ratings, stops, documents by id', () => {
  for (const seg of ['events', 'issues', 'ratings', 'stops', 'documents']) {
    assert.ok(storeAccess(billing, 'GET', `/api/${seg}/123`), seg);
  }
});

test('billing: cannot POST to events (regression — billing should not write events)', () => {
  assert.ok(!storeAccess(billing, 'POST', '/api/events/123'));
});

test('billing: can access photos', () => {
  assert.ok(storeAccess(billing, 'GET',  '/api/photos/abc.jpg'));
  assert.ok(storeAccess(billing, 'POST', '/api/photos/abc.jpg'));
});

test('billing: can download receipt PDFs', () => {
  assert.ok(storeAccess(billing, 'GET', '/api/shipments/YYC-1001/receipt.pdf'));
});

test('billing: BLOCKED from /api/tracking/fleet — regression test for recent fix', () => {
  assert.ok(!storeAccess(billing, 'GET',  '/api/tracking/fleet'));
  assert.ok(!storeAccess(billing, 'POST', '/api/tracking/fleet'));
});

test('billing: blocked from templates', () => {
  assert.ok(!storeAccess(billing, 'GET',  '/api/templates'));
  assert.ok(!storeAccess(billing, 'POST', '/api/templates'));
});

test('billing: blocked from locations (fleet-safety concern)', () => {
  assert.ok(!storeAccess(billing, 'GET',  '/api/locations'));
  assert.ok(!storeAccess(billing, 'POST', '/api/locations'));
});

test('billing: blocked from customer-team', () => {
  assert.ok(!storeAccess(billing, 'GET',  '/api/customer-team'));
  assert.ok(!storeAccess(billing, 'POST', '/api/customer-team'));
});

test('billing: blocked from integrations', () => {
  assert.ok(!storeAccess(billing, 'GET',  '/api/integrations'));
  assert.ok(!storeAccess(billing, 'POST', '/api/integrations/webhook'));
});

// ---------------------------------------------------------------------------
// 6. /api/events/:id/... — billing allowed GET, blocked POST
// ---------------------------------------------------------------------------
test('/api/events/:id/something — billing GET allowed, POST blocked', () => {
  assert.ok(storeAccess(billing, 'GET',  '/api/events/42/notes'));
  assert.ok(!storeAccess(billing, 'POST', '/api/events/42/notes'));
});

// /advanced suffix is readable by everyone (read-only)
test('/path/advanced suffix — readable by all restricted roles', () => {
  for (const a of restrictedActors) {
    assert.ok(storeAccess(a, 'GET',  '/api/shipments/YYC-1001/advanced'), a.store_permission);
    assert.ok(storeAccess(a, 'HEAD', '/api/shipments/YYC-1001/advanced'), a.store_permission);
  }
  // But a POST to /advanced is not covered by this shortcut (falls through)
  assert.ok(!storeAccess(tracking, 'POST', '/api/shipments/YYC-1001/advanced'));
  assert.ok(!storeAccess(billing,  'POST', '/api/shipments/YYC-1001/advanced'));
});

// ---------------------------------------------------------------------------
// 7. storeAdmin — throws for non-owner/admin, passes for owner/admin
// ---------------------------------------------------------------------------
test('storeAdmin: passes silently for owner', () => {
  assert.doesNotThrow(() => storeAdmin(owner));
});

test('storeAdmin: passes silently for admin', () => {
  assert.doesNotThrow(() => storeAdmin(admin));
});

test('storeAdmin: passes silently for store with no store_permission (defaults to owner)', () => {
  assert.doesNotThrow(() => storeAdmin(noPerms));
});

test('storeAdmin: throws 403 for booking permission', () => {
  let err;
  try { storeAdmin(booking); } catch(e) { err = e; }
  assert.ok(err, 'expected an error to be thrown');
  assert.equal(err.status, 403);
});

test('storeAdmin: throws 403 for tracking permission', () => {
  let err;
  try { storeAdmin(tracking); } catch(e) { err = e; }
  assert.ok(err, 'expected an error to be thrown');
  assert.equal(err.status, 403);
});

test('storeAdmin: throws 403 for billing permission', () => {
  let err;
  try { storeAdmin(billing); } catch(e) { err = e; }
  assert.ok(err, 'expected an error to be thrown');
  assert.equal(err.status, 403);
});

test('storeAdmin: throws 403 for non-store role (broker)', () => {
  let err;
  try { storeAdmin({role: 'broker'}); } catch(e) { err = e; }
  assert.ok(err, 'expected an error to be thrown');
  assert.equal(err.status, 403);
});

test('storeAdmin: throws 403 for non-store role (driver)', () => {
  let err;
  try { storeAdmin({role: 'driver'}); } catch(e) { err = e; }
  assert.ok(err, 'expected an error to be thrown');
  assert.equal(err.status, 403);
});

// ---------------------------------------------------------------------------
// 8. Property test — for every restricted role any unexplicit path blocks
//    non-GET methods (except booking, which passes all methods through its catch-all)
// ---------------------------------------------------------------------------
test('property: tracking and billing block POST on arbitrary unknown path', () => {
  const unknownPaths = [
    '/api/foobar',
    '/api/widgets/123',
    '/api/some/deep/path',
  ];
  for (const p of unknownPaths) {
    assert.ok(!storeAccess(tracking, 'POST', p), `tracking POST ${p}`);
    assert.ok(!storeAccess(billing,  'POST', p), `billing POST ${p}`);
  }
  // billing GET on unknown paths: returns false (no catch-all for billing)
  for (const p of unknownPaths) {
    assert.ok(!storeAccess(billing, 'GET', p), `billing GET ${p}`);
  }
  // tracking GET on unknown paths: returns true — tracking has a read catch-all
  for (const p of unknownPaths) {
    assert.ok(storeAccess(tracking, 'GET', p), `tracking GET ${p}`);
  }
});

test('property: booking allows all methods on arbitrary unknown path (catch-all)', () => {
  const unknownPaths = [
    '/api/foobar',
    '/api/widgets/123',
  ];
  for (const p of unknownPaths) {
    assert.ok(storeAccess(booking, 'POST',   p), `booking POST ${p}`);
    assert.ok(storeAccess(booking, 'GET',    p), `booking GET ${p}`);
    assert.ok(storeAccess(booking, 'DELETE', p), `booking DELETE ${p}`);
  }
});
