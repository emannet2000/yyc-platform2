# YYC Brokers — three apps, one shared database

Each role has its own app: its own server process, port, login, API and screens.
The three apps share one SQLite database (`data/yyc.db`), which is how a shipment moves
from the store owner, to the YYC broker, to the driver.

| App | Folder | URL | Who signs in | Sign-up |
|---|---|---|---|---|
| Store owner | `store-app/` | http://localhost:3001 | `store` users | Yes |
| Driver (trucker) | `driver-app/` | http://localhost:3002 | `driver` users | Yes (needs broker approval) |
| YYC broker | `broker-app/` | http://localhost:3003 | `broker` users | No — created by YYC operations |

A token from one app is rejected by the others (each app signs with its own secret and only
accepts its own role), and each app only exposes the endpoints its role needs.

## Run

Use Node.js 22 or newer. The `allowScripts` settings in `package.json` let
npm 12 build Argon2; better-sqlite3 13 uses bundled native binaries and does
not need a build script. If an existing installation reports a missing
`argon2.node` binary, run `npm rebuild argon2` before starting the apps.

```bash
npm install
npm run migrate
npm run seed          # demo accounts, password: demopassword
npm start             # starts all three apps

# or one at a time:
npm run start:store   # :3001
npm run start:driver  # :3002
npm run start:broker  # :3003
```

Demo accounts (password `demopassword`): `store@example.com`, `driver@example.com`, `broker@example.com`.

Environment variables: `DB_PATH` (default `data/yyc.db`), `PORT` (overrides an app's port),
`STORE_JWT_SECRET` / `DRIVER_JWT_SECRET` / `BROKER_JWT_SECRET` (set these for anything beyond local dev),
`UPLOAD_DIR` (photos, default `data/uploads`), `GEOCODER_URL` / `ROUTER_URL` (map services, default OpenStreetMap
Nominatim + OSRM), `GEO_OFFLINE=1` (no outside map calls: straight-line routes, ETA at 50 km/h),
`TILE_URL` / `TILE_ATTRIBUTION` / `TILE_MAX_ZOOM` (map tiles; default OpenStreetMap — see the maps note below).

## Maps, GPS, ETA and photos

- **Real GPS**: while a driver has an active job (Assigned / In transit), the driver app sends the phone's
  location (`POST /api/tracking/position`) every ~10 s or 40 m, plus every 30 s when parked. Outside a job it is
  refused, so drivers are never tracked off the clock. Browsers only allow location on **https://** (or localhost),
  and a web page stops sending when the phone is locked; background tracking would need a native app.
- **Storage**: points in `tracking_snapshots` (linked to the shipment), addresses/route on `shipments`,
  lookups cached in `geo_cache` / `route_cache`.
- **Read a location**: `GET /api/tracking/:id` returns pickup + destination pins, the planned road route, the driver
  position, the path driven and the ETA (road route from the truck to the next stop). `GET /api/tracking/fleet`
  (broker) returns every truck.
- **Live updates**: `GET /api/live` is an event stream (`position`, `shipment`). Maps move by themselves and
  screens refresh when someone else changes a delivery (not while you're typing).
- **Maps**: Leaflet + OpenStreetMap tiles, in the shipment drawer (all apps), the store's Track page, the driver's
  On the road page (with Navigate → Google Maps), the broker's Live dispatch (fleet), and the booking form
  (address pins the store can drag). For heavy production use, switch the tile/geocoder/router to a paid provider.
  OpenStreetMap's volunteer tile servers only allow light use and **block apps that send no referer** (the app
  previously did, via `Referrer-Policy: same-origin` — now `strict-origin-when-cross-origin`). If tiles still show
  "Access blocked", set `TILE_URL` to a provider you're allowed to use; the server passes it to the browser at
  `/api/map-config`.
- **Photos**: proof of pickup and proof of delivery are required photos, plus optional problem photos and extra
  photos. They're shrunk in the browser, stamped with the GPS position, stored under `data/uploads/`, and only
  served to signed-in users who can see that delivery (`GET /api/photos/:id`).
- **Demo without a phone**: in the broker app, open an in-transit delivery and click *Demo: move driver along route*.

## Receipts, statements and receiver messages

- **Receiver messages**: the booking form takes an optional receiver name, mobile and email. The receiver gets the live
  tracking link by text/email when the driver picks up, a message if the ETA moves past the delivery window, and one
  when the truck is about 15 minutes away. Each is sent at most once per delivery; the store and broker see what was
  sent in the delivery drawer. Needs Twilio (texts) and/or SMTP (email) in `.env`.
- **Delivery receipt (PDF)**: `GET /api/shipments/:id/receipt.pdf` once delivered: route, times, driver, GPS of the
  proof photos, the photos, the signature and the history. Download it from the delivery drawer; it is also attached
  to the store's "delivered" email.
- **Driver pay statements (PDF)**: `GET /api/money/statement.pdf?week=YYYY-MM-DD` (driver: own; broker: add
  `&driver=<id>`). From the driver's My pay page and the broker's Money page. Every Monday from 7am (Calgary time)
  the broker app emails each driver who delivered last week their statement (once per week, see `statement_runs`).

## Backups

`npm run backup` (and every `BACKUP_HOURS` while running) saves a consistent copy of the database and new photos to
`BACKUP_DIR`. On Render that is the same disk as the database, so also set `BACKUP_S3_*` (see `.env.example`):
each backup is then gzipped and uploaded to S3, Cloudflare R2 or Backblaze B2, photos and driver documents are
uploaded once each, and the newest `BACKUP_OFFSITE_KEEP` database copies are kept. If an upload fails, brokers get an
alert in the app. To restore from off-site: download a `db/yyc-*.db.gz`, `gunzip` it, and use `npm run restore`.

## Tests

`npm test` runs the workflow rules, the off-site backup (against a fake S3 server), and an end-to-end run that starts
the three apps on a throwaway database and takes one delivery from request to delivered. GitHub Actions runs it on
every push (`.github/workflows/test.yml`). Tests never send real email or texts.

## Driver phone app (background GPS)

A web page stops sending GPS when the phone is locked. `mobile/driver/` wraps the driver app in a native shell
(Capacitor) with a background-location plugin, so tracking continues with the screen off, still only during an
active job. It loads the live driver site, so web changes need no app update. See `mobile/driver/README.md`.

## Layout

```
store-app/   server.js (which modules + actions this app exposes)   frontend/ (index.html, main.js, views/)
driver-app/  server.js                                               frontend/
broker-app/  server.js                                               frontend/
shared/
  backend/   createApp.js (starts one app), static.js, db/, migrations/, modules/
  frontend/  js/ (app.js start-up + routing, api/, actions.js, case.js, ui/), css/, assets/
  scripts/   migrate.js, seed.js
scripts/     start-all.js
data/        yyc.db
```

Each app serves its API under `/api` and the shared frontend code under `/shared/`.

## Backend modules (`shared/backend/modules/`)

Each module has `routes.js` (HTTP endpoints) and `service.js` (logic + database). Modules call
each other's services, never each other's routes. Each app's `server.js` picks which modules it uses.

| Module | Store app | Driver app | Broker app |
|---|---|---|---|
| `auth` — login, profile | login, register | login, register | login only |
| `shipments` — workflow (`policy.js`: who can do what) | create, `accept`, `cancel` | `accept-job`, `decline`, `pickup`, `deliver` | `quote`, `requote`, `offer` |
| `drivers` — approval | — | — | list, approve |
| `events` — history log | ✓ | ✓ | ✓ |
| `quotes` — quote history | price only | rate only | both |
| `issues` — problems | report | report | report, resolve |
| `tracking` — GPS, route, ETA | read | read + send own GPS | read + fleet + demo |
| `photos` — proof photos | ✓ | ✓ | ✓ |
| `geo` — address search | ✓ | — | ✓ |
| `live` — live updates | ✓ | ✓ | ✓ |

## Deploy on Render with Docker

Create a Render Blueprint from this repository and select the branch containing
`render.yaml`. It provisions one paid Docker web service with a 1 GB persistent
disk. All three apps share `/var/data/yyc.db` and `/var/data/uploads`.

- Supply two HTTPS origins for `DRIVER_PUBLIC_URL` and `BROKER_PUBLIC_URL`, such as
  `https://driver.yourdomain.com` and `https://broker.yourdomain.com`. Add both
  hostnames to the **same** Render service under **Custom Domains**, then follow
  Render's DNS instructions.
- Open the service's `onrender.com` URL for the store app. To use a custom store
  hostname, add it to the same service and set `STORE_PUBLIC_URL` to that origin.
- In the Render Shell, run `npm run create-broker -- you@example.com "Your Name"`
  to create the initial broker. Migrations run automatically at startup.
- Open the driver HTTPS URL on a phone and allow location access while testing an
  assigned or in-transit shipment.

## Run locally with Docker Compose

Use Docker Compose 2.24 or newer. Stop any YYC processes currently using your
local database before starting the container. Run these commands from the
project directory:

```sh
mkdir -p data
export YYC_UID="$(id -u)" YYC_GID="$(id -g)"
docker compose up -d --build
docker compose ps
```

| App | Local URL |
|---|---|
| Store | http://store.localhost:10000 |
| Driver | http://driver.localhost:10000 |
| Broker | http://broker.localhost:10000 |

The container uses the existing `data/yyc.db`, `data/uploads/`, and
`data/backups/`. Startup applies pending migrations. For an empty demo database,
run `docker compose exec yyc npm run seed` after the service is healthy.
An existing `.env` is optional. Compose supplies the local ports, URLs and
storage paths. Set `YYC_PORT` if port 10000 is in use.

Use `docker compose logs -f yyc` to view logs and `docker compose down`
to stop the stack. The local URLs work on the computer running Docker.
Use the Render HTTPS Driver URL for GPS tests from a separate phone.


## Recovering interrupted deliveries

The delivery drawer shows recovery forms for each role. Every recovery requires a
reason and records the changed values in shipment history.

- Brokers can withdraw an offer and release an assigned driver before pickup.
  Unanswered offers expire after 30 minutes (`OFFER_TTL_MIN`, set 0 to disable).
  Drivers can request release; stores can request cancellation; brokers can
  approve cancellation before pickup or decline pending requests.
- After pickup, goods remain in custody: brokers can arrange a handover to another
  eligible driver, with explicit confirmation that custody changed. Cancellation
  after pickup is handled by returning the goods, not deleting the delivery.
- Drivers record a failed attempt; brokers arrange a retry with a date or direct a
  return to pickup. The driver confirms a return with a photo and recipient.
  Returned deliveries have a return receipt. Neither returns nor cancellations
  automatically charge the customer: brokers record agreed charges and driver pay
  in the exception settlement form. A customer charge can be zero when driver pay
  is positive. Invoice corrections handle changes after settlement.
- Stores and brokers can correct bookings before pickup. Changes to route, stops,
  load, truck requirements, or schedule withdraw dispatch and clear the quote;
  a fresh quote and customer acceptance are required. Contact-only and note edits
  preserve dispatch. Brokers can correct destinations and receiver instructions
  after pickup; these changes are audited and notify the affected users.
- Final delivery normally requires a signature. A broker can approve an unattended
  drop or a refusal-to-sign exception with a reason. Photos and delivery details
  remain required, and the approval appears on the receipt.

Dispatch now requires current, broker-verified licence and insurance documents;
missing documents and disabled drivers block new dispatch. A date-only booking
reserves a driver's whole day; undated jobs conflict with other bookings. Separate
service days may be assigned, but a driver must finish the current load before
another pickup. Drivers select their current GPS job when multiple assignments
exist. The loaded job takes precedence over future assignments.

Receiver messages use a persistent queue with leases and exponential retries
(up to eight attempts). Brokers can retry unsuccessful messages in the delivery
drawer. An interrupted send may be delivered twice if the provider accepted it
before the app crashed; the queue cannot guarantee exactly-once external sends.
Not-configured channels require configuration and a manual retry.

Repeat bookings retain receiver contacts and use one durable record per template
and service date. Failed creation is retried; future dates missed during downtime
are caught up. Past missed dates are flagged for broker review rather than booked
retroactively. Stores see failures and can edit saved booking details. Catch-up
history starts when this feature is migrated or a repeat schedule is enabled.

Money screens support partial payments, credits (including GST), refunds, and
reversing entries. Original invoice amounts remain unchanged; balances and exports
reflect corrections. Voiding an invoice requires an explicit choice to keep the
driver obligation or void an unpaid payout. Paid payouts must be reversed first.
These actions record transactions; they do not move funds through a bank or card
processor. Weekly statements group invoices by issue week and payouts by creation
week, with corrections reflected in those original cohorts.

Startup applies the new migration automatically. Existing approved drivers must
upload their required documents and have them verified before new dispatch.


## Platform features

- **Driver offline mode:** pickup, delivery, failed-attempt, return, and intermediate
  stop evidence is saved in IndexedDB before submission. Pending uploads shows
  retries, conflicts, and an evidence export. Open the app online once to prepare
  its assets and job details. Keep the app open to sync; background synchronization
  while the browser is closed is not guaranteed. Pending work survives sign-out
  and is visible only when the same driver signs back in. Browser storage clearing
  removes local evidence, so export unresolved work before clearing storage.
- **Password recovery and verification:** links are single-use and expire after
  one hour. Store invitations expire after 48 hours. Account assistance lets brokers
  email a reset link without seeing or choosing the user's password. Recovery and
  password changes revoke prior sessions through an account version. Configure
  SMTP and each role's public URL; enable `REQUIRE_VERIFIED_EMAIL=1` to require
  verification before operational writes. Existing accounts are grandfathered as
  verified at migration. Public recovery requests are rate limited and do not
  reveal whether an email is registered.
- **Attention queue:** brokers assign unquoted jobs, waiting offers, failed
  deliveries, cancellation/release requests, open issues, and document reviews to
  a colleague, with follow-up notes. Items leave the queue when the source work is
  resolved.
- **Customer rates:** agreements specify truck type, an optional destination
  address substring (zone), base/distance/pallet/stop rates, a minimum charge, and
  target margin. The most specific matching zone wins. These populate the quote
  suggestion; brokers still review and send the quote. Zone-only agreements with
  zero distance rate can work without map coordinates.
- **Shipment conversations:** accessible participants can post messages and photo
  attachments in the delivery drawer. Each user has an unread marker. Messages
  remain in history; reassigned drivers lose access to shipments they no longer
  handle. Messages require a connection.
- **Daily trips:** brokers order accepted jobs into a driver's day. Each job's
  pickup and drop-offs finish before the next pickup, avoiding combined loads.
  An explicit trip allows multiple jobs on the same day; unplanned date-only jobs
  continue to reserve the whole day. Travel estimates use configured routing plus
  15 minutes of handling per stop. Trip order cannot be rearranged after work
  starts. Drivers only see jobs assigned or offered to them. Correcting or releasing
  a booking removes its outdated trip entries.
- **References:** customer references and purchase orders are searchable and appear
  on invoices, exports, and receipts. Saved bookings and Book again retain them.
- **Operations reporting:** Reports includes quote turnaround, offer acceptance,
  failed attempts, return driver cost, and repeat customers. Financial reports can
  group margin by route as well as customer, driver, week, or month. Operational
  metrics use requests created in the selected period; financial metrics retain
  their documented delivery/cohort basis.
- **Store teams and locations:** owners/admins invite staff with admin, booking,
  tracking, or billing access. Authorization is enforced on the server, navigation
  reflects the permission, and staff audit entries retain their own identity.
  Invitations create a separate login and require an email not already registered.
  Owners/admins save locations for reuse in the booking form; staff can change their
  own profile and password without changing the store owner's account.

### Online invoice payments

The store's Pay online button creates a Stripe Checkout session for the current
outstanding CAD balance, including the invoice's existing GST. Set
`STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` using test credentials first.
Register `https://<store-origin>/api/payments/webhook` for
`checkout.session.completed` and `checkout.session.async_payment_succeeded`.
The implementation follows [Stripe Checkout](https://docs.stripe.com/api/checkout/sessions/create)
and [webhook verification guidance](https://docs.stripe.com/events/manage-webhook-endpoints).

A successful browser redirect never marks an invoice paid. A signed, recent
webhook must match a saved session, invoice, amount, and CAD currency. Repeated
provider events cannot record another payment. Amount mismatches and payments
that exceed a changed balance go to Money for reconciliation. Brokers can match
an existing unreversed payment entry with the same provider reference and a reason; unmatched/excess funds require
review and, when appropriate, a refund through the provider. The in-app refund
ledger records a refund; it does not initiate a Stripe refund.

Payment confirmations and invoice reminders use a persistent email outbox.
Overdue invoices are checked by the broker worker; reminders are limited to once
per invoice per seven days. Brokers can also queue reminders from Money.
Live keys and live webhook events require the explicit `STRIPE_ALLOW_LIVE=1`
setting. No live payment or email delivery is exercised by the test suite.
Checkout requires both the API key and webhook secret before accepting payments.

### Validation

`npm test` covers delivery workflows, access isolation, single-use account links,
payment signatures/replay, queue durability with IndexedDB, and migration of
existing records. `npm run test:browser` runs a headless Chromium acceptance check
for feature screens and an offline photo submission. Set `CHROME_BIN` if Chromium
is installed somewhere other than `/usr/bin/chromium`; that optional test skips
when the browser binary is absent. Tests use temporary databases and browser
profiles, disable SMTP/Twilio, and mock payment-provider requests.


## Daily productivity tools

- **Import bookings (store):** download the CSV template, upload or paste up to
  200 records (1 MB), review every validation result, and confirm creation.
  Bookings are created together in one transaction only after all rows pass.
  The preview hash prevents confirming changed data. Repeating the same normalized
  batch for the same store retrieves its existing shipment IDs; it does not create
  another batch. Duplicate rows within a file are rejected. This protection is for
  whole batches, not a rule forbidding reuse of a purchase order across shipments.
  Each import creates one broker notification for the batch. Importing requires
  owner, admin, or booking permission and a connection.
- **Follow-ups (broker):** create private tasks, link a delivery, assign a broker,
  choose priority and a deadline, then complete, reopen, or reschedule them. Every
  revision retains a history. Stale edits are rejected so one broker cannot silently
  replace another's change. The broker worker sends one due reminder per revision
  to the current active assignee. Use the drawer's Create a follow-up action to
  prefill the delivery number.
- **Arrival and time on site (driver):** record arrival at pickup, the next drop-off,
  the final destination, or the return pickup. Pickup/delivery/stop completion,
  failed attempts, release, handover, and cancellation close the relevant open visit.
  Retry visits retain separate records. Arrival actions also work through the
  offline evidence queue, preserving device times and per-delivery action order.
  Device times must be within seven days and at most five minutes ahead of the
  server; recorded-at time is retained separately. Site duration includes loading
  and unloading, is shown in the drawer and receipt, and is summarized in Reports.
  It does not automatically add waiting charges.
- **Saved delivery views and exports:** delivery lists support service-date ranges,
  personal named searches, and filtered CSV export. Staff members' saved searches
  are independent even within the same store. Exports enforce the same tenant and
  price visibility as the app, neutralize spreadsheet formulas, and are capped at
  10,000 rows per export; narrow the filters for larger datasets. Paging continues
  beyond 200 records. Drivers can filter their cached job list while offline; saving
  a view or downloading a server export requires a connection.

Startup applies migration `010_daily_productivity.sql` automatically. These tools
use the existing notification and permission settings and need no new credentials.

### Advanced operations

Run `npm install` and `npm run migrate`, then restart all three apps. `npm start` also applies migrations. Database parent folders are created automatically, including a custom `DB_PATH` on a fresh install.

- **Dispatch scenarios:** Brokers compare cost and workload alternatives for up to 30 unplanned, accepted jobs on one service date. The insertion heuristic checks truck capacity, liftgate, availability, fleet readiness, delivery windows and shifts. Extra stops are included. Existing offers, assignments and loaded jobs stay fixed; excluded drivers support vehicle breakdown scenarios. Estimates use geographic distance × 1.3, 50 km/h and a handling allowance learned from recorded visits (15 minutes until enough evidence exists). These are planning estimates without live traffic or a guarantee of optimal routes. Apply a preview within 15 minutes; any changed shipment or fleet data requires a new preview. Applying creates trip plans and sends offers; drivers accept them individually.
- **Receiver self-service:** Existing `/t/<token>` links now allow receiving hours, access instructions, rescheduling requests and problem reports. Hours and instructions become visible to operations immediately. Brokers accept or reject other requests with a reason. Pre-pickup rescheduling clears the old quote and driver assignment for renewed commercial approval. Loaded jobs need an explicit failed-delivery decision first. Links remain capability scoped and expire seven days after completion; anyone holding the link can submit an update, so share it only with the intended receiver.
- **Cargo custody:** Add labelled units in the delivery drawer before pickup, optionally assigning units to extra stops. Download printable Code 128 SVG labels, scan an existing code, or supply an SSCC with a valid check digit for a GS1-128 label. Generated YYC codes are internal identifiers, not allocated GS1 identifiers. Drivers scan every listed unit at pickup, its delivery location, or return. Camera scanning uses browser BarcodeDetector where available; hardware scanners and manual entry also work. Driver scans join the existing offline queue and sync before dependent evidence. Unexpected and duplicate scans are rejected. Broker handovers require all loaded codes and preserve the custodian audit. A broker can reset a mistaken pickup scan with a reason before pickup. Removing a pending unit preserves its previous audit history.
- **Contract surcharges:** Customer rate agreements support fuel percentage, free waiting minutes per visit, waiting cents/minute, liftgate, redelivery and return charges. Calculate proposals from the delivery drawer. Brokers approve each amount with a reason; calculation alone does not bill the customer. Approved charges create separate numbered debit notes when an invoice exists or is issued. The original invoice remains intact; ledger balances, payment links, statements and printable invoices include debit notes. Recalculation subtracts already approved amounts.
- **Exception watch:** Broker priority scores explain overdue quotes, unanswered offers, unassigned jobs, failed delivery, pending decisions, fleet/document problems, elapsed windows and stale or late tracking. Scores are explainable rules, not learned probabilities. Recovery remains an explicit broker decision.
- **Claims:** Store owners, administrators and billing staff can open claims and reference shipment photo evidence. Brokers assign claims, add private notes, review, approve or reject, and settle. Approved claims can create an invoice credit exactly once or record an external settlement reference. External settlement records do not transfer money. Credits may leave an overpaid balance that needs a separate refund decision.
- **Fleet readiness:** Drivers record inspections, defects and odometer readings. Brokers manage vehicle state, shift/depot/cost settings, inspection frequency, service thresholds and maintenance windows, and resolve defects. A failed latest inspection, unresolved blocking defect, due service or scheduled maintenance blocks offers, acceptance and pickup. Completing service does not silently advance the next service threshold; update it explicitly after service.

### Customer API and signed webhooks

Store owners/administrators and brokers (for a selected store) manage integrations. API keys are shown once, stored as hashes, scoped, expiring and revocable. Use the **store app** origin with `Authorization: Bearer <key>`:

| Method | Endpoint | Scope |
|---|---|---|
| GET | `/api/customer-api/v1/shipments` | `shipments:read` |
| GET | `/api/customer-api/v1/shipments/<id>` | `shipments:read` |
| POST | `/api/customer-api/v1/shipments` | `bookings:write` |

Bookings use the same required fields as the store booking form: `pickup`, `destination`, `goods`, `pallets`, `kg`, `type`, `requested_date`, with optional references, coordinates and receiver details. Supply a unique `Idempotency-Key` of 16–80 letters, digits, underscores or hyphens. Reusing it with the same body returns the original booking; a changed body returns a conflict. Keys and shipments are tenant scoped. Read/write limits apply per API client.

Configure a stable 64-hex-character `INTEGRATION_MASTER_KEY`, add a public HTTPS endpoint in Integrations, save its one-time signing secret, then set `WEBHOOK_DELIVERY_ENABLED=1`. The broker's existing operations worker sends queued operational shipment events. Each payload has a stable `id`, `type: shipment.updated`, timestamp and a customer-safe snapshot. Financial and private broker events are excluded. Verify `YYC-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256>` over `timestamp + '.' + rawBody`, enforce a short timestamp tolerance, and deduplicate `YYC-Event-Id`. Return 2xx to acknowledge. Retries use exponential backoff with eight automatic attempts; review failed attempts in Integrations. Delivery is at least once. Secret rotation affects subsequent attempts, including queued events.

Webhook URLs require HTTPS port 443, reject private/reserved addresses, recheck DNS at send time, pin a validated address for the connection and do not follow redirects. Keep the master key backed up securely: replacing it makes existing OAuth ciphertext unreadable and changes webhook secrets. No webhook or accounting worker sends requests unless its enable switch is set.

### QuickBooks Online

1. Create an Intuit OAuth app and a sandbox company. Set `QBO_CLIENT_ID`, `QBO_CLIENT_SECRET`, `QBO_REDIRECT_URI` to the broker app's `/api/accounting/callback`, and the stable `INTEGRATION_MASTER_KEY`. Register the exact redirect with Intuit.
2. Set `QBO_SERVICE_ITEM_ID` and the Canadian GST `QBO_TAX_CODE_ID` to verified records in that company. Confirm your company currency, tax setup and rounding with a sandbox invoice before enabling routine synchronization.
3. In the broker **Accounting sync** screen, connect QuickBooks and queue an export. Set `QBO_SYNC_ENABLED=1` to enable automatic queueing and delivery by the broker worker. The default environment is `sandbox`; production requires both `QBO_ENV=production` and `QBO_ALLOW_LIVE=1`.

The adapter exports customers, original invoices, separate debit-note invoices, credit memos and straightforward payment records. OAuth state expires and is single-use; access and rotated refresh tokens are encrypted at rest. Jobs are company scoped, keep stable request IDs and request bodies for retries, and retain remote IDs. Successful remote invoice totals must match the local invoice; discrepancies enter review without recreating the remote invoice. A changed local export enters review rather than overwriting accounting history. One-way export does not ingest accounting edits or collect payments.

Credit memos require application to the invoice in QuickBooks before marking the job reconciled. Payments involving debit notes or credits, refunds, reversals and voids require explicit reconciliation; the screen provides the local record, remote ID and reason. Verify the record in QuickBooks and supply a remote ID plus a reconciliation note. Failed unexported jobs can retry; ambiguous responses should be inspected in QuickBooks before retrying. Disconnecting stops delivery; it does not delete remote records. Switching companies creates a separate export history.

Implementation references: [Intuit OAuth](https://static.developer.intuit.com/output_html/qbo/docs/develop/authentication-and-authorization/oauth-2.0.html), [Intuit request IDs](https://static.developer.intuit.com/output_html/qbo/docs/learn/learn-basic-field-definitions.html), [Intuit linked transactions](https://static.developer.intuit.com/output_html/qbo/docs/workflows/manage-linked-transactions.html).

### Validation

`npm test` covers workflow, financial, permission, offline and advanced operation cases. `npm run test:browser` additionally exercises the real store/broker screens, receiver updates and offline driver barcode scans plus pickup evidence in Chromium. Integration tests use injected adapters and isolated databases; they do not send live emails, webhooks, payments or accounting writes.

Pure business calculations live in `shared/domain/time.js`, the pricing, agreement and check-in `policy.js` modules, and `shared/frontend/js/offline-policy.js`. They receive timestamps, timezones, shipment snapshots, agreement cards and history as inputs. Database queries, clock reads, network requests and browser storage stay in service adapters. Keep new decisions in these pure modules and supply external observations from adapters; do not import database or browser modules into the calculation layer.

- `npm run test:unit` runs the isolated calculation, rendering, navigation and function-inventory tests without starting app servers or opening databases.
- `npm run test:unit:coverage` requires 100% function coverage for the selected pure modules and inventory helpers. Tests include frozen inputs, deterministic generated cases, pricing history, device-time bounds and delivery-window boundaries. This target is limited to the modules explicitly listed in the command.
- `npm run test:coverage` reports line, branch and function coverage for code loaded by the full test suite. Files never imported by tests are absent from Node's coverage report; this is not an app-wide completeness guarantee or proof that functions are pure.
- `npm run audit:functions` prints a read-only JSON inventory of authored JavaScript, including unimported files and nested callbacks, with source locations and direct calls. It excludes dependencies and vendored code. Direct calls support review; the inventory does not certify purity or unit-test coverage. To save clean JSON, run `node scripts/audit-functions.js > /tmp/yyc-functions.json`.

The app-wide conversion and per-function unit-test effort is ongoing. Route handlers, database access, filesystem commands, notifications and browser event handlers still perform effects; their business decisions should be extracted incrementally while existing integration tests protect behavior.

### Install on a phone

The store, driver and broker URLs are separate installable PWAs. Open the relevant HTTPS URL on the phone, then choose **Install app**. On iPhone or iPad, open the URL in Safari and use **Share → Add to Home Screen**. Each app opens without browser navigation controls. The installation control is available on the login screen too.

The app shell is available offline after its initial download. Driver evidence uses the durable account-scoped upload queue. Store and broker changes require a connection. A PWA cannot guarantee continuous GPS reporting while the phone is locked; use the existing native driver wrapper when background tracking is required. New app shells wait until the user selects **Update and reload**; finish unsaved forms before reloading. Saved driver evidence remains in IndexedDB.

`npm run test:pwa` runs a real Chromium mobile-viewport check for all three role apps: manifest installability, horizontal overflow, service-worker control and an offline reload. Set `CHROME_BIN` when Chromium is installed elsewhere.

### Release checks and recovery

Run `npm test`, `npm run test:production`, `npm run test:pwa` and `npm audit --omit=dev --audit-level=high` before releasing. The production test runs the actual gateway with `NODE_ENV=production`, checks HTTPS through a locally trusted test certificate, exercises booking through invoicing and role permissions, injects server failures to verify alert creation, restarts the app on persistent files, and restores a backup into an isolated database and upload directory. It uses temporary accounts and data, with external messaging, payments and webhooks disabled. It does not certify public DNS, Render certificates, live email delivery or an external uptime monitor.

For each real release, record the deployed commit or image digest and the previous successful Render deploy. Run `npm run backup` before migrations, retain the printed database backup and its sibling `uploads/` directory off-site, and verify the backup using an isolated restore. Confirm `/healthz` and all three role URLs after deployment. `/healthz` checks the store, driver and broker database-backed health endpoints. In-app server error alerts are broker-only and queue email after three failures within an hour; SMTP must be configured to deliver that email. Configure an external HTTPS monitor for `/healthz` to catch total process or host outages, which in-app alerts cannot report.

If a release fails, stop new operational writes and retain a fresh backup before recovery. In Render's **Deploys** page, choose the previous successful deploy's **Rollback** action. Check migration compatibility first: a code rollback leaves the persistent disk unchanged. If the old code cannot use the migrated schema, stop every app and worker that uses the database, restore the chosen pre-release backup with `npm run restore -- /absolute/path/to/backup.db --yes`, and start the matching release. `DB_PATH` and `UPLOAD_DIR` must target the intended persistent volume; restore never belongs on a running SQLite database. The previous database is copied to `.before-restore`. Reconcile bookings and payments created after the restored snapshot before allowing writes again.

After recovery, verify `/healthz`, role logins, a known delivery's invoice and receipt photos, and the broker error-alert page. Keep automatic deploys disabled until the failing change is corrected. Render's dashboard rollback disables automatic deploys; an API rollback does not. See [Render rollback behavior](https://render.com/docs/rollbacks). A database backup and restore are separate from Render's code rollback.
