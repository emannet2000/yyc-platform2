# YYC Brokers

YYC Brokers runs as one web app. Open http://localhost:3000 to choose a workspace.
All workspaces share one SQLite database (`data/yyc.db`), so bookings, quotes,
dispatch and delivery updates follow the same shipment.

| Workspace | Local route | Sign-up |
|---|---|---|
| Store owner | `/store/` | Yes |
| Driver | `/driver/` | Yes, with broker approval |
| YYC broker | `/broker/` | Accounts created by YYC operations |

Each workspace signs in its own role and exposes only the actions that role can use.

## Run

```bash
npm install
npm run seed          # optional demo accounts
npm start             # applies migrations and starts YYC on port 3000
```

On a fresh database, run `npm run migrate` before `npm run seed`.

Demo accounts (password `demopassword`): `store@example.com`, `driver@example.com`, `broker@example.com`.

Environment variables: `DB_PATH` (default `data/yyc.db`), `PORT` (default 3000),
`APP_PUBLIC_URL` (the public HTTPS origin used for email and tracking links),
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
- **Demo without a phone**: open `/simulator/` from the workspace chooser. Choose an on-time delivery, a two-stop route, a traffic delay, an unavailable receiver, or GPS signal loss. Use the milestone picker to jump straight to an event in the selected scenario. Choose **Practice a delivery** to build a booking, request a revised quote, compare drivers and simulate a decline or expired offer. Complete one or two drop-offs with separate proof, try a retry or return for an unavailable receiver, and review the session outcome and receiver updates. Practice mode includes guided exercises for second-stop recovery and dispatch reassignment, saves progress in the browser, compares retry and return outcomes, and can print or download a session report. You can also save and compare named practice runs, share a custom setup, simulate GPS loss and recovery in the role views, open the receiver tracking preview, and request and approve sample proof corrections. For an unavailable receiver, try both demo outcomes by retrying the drop-off or returning to the warehouse. Select any visited timeline event to jump back or forward. Playback speed can be changed during a demo, and each scenario has a link that opens it at the beginning. The receiver panel previews pickup, arrival and delay messages using the simulated delivery window. The demo runs in the browser with sample data.

- **Dispatch lab**: open `/simulator/dispatch.html` to dispatch three fictional shipments with two trucks. Advance the simulation clock, preview and confirm new stop orders, manage expired offers and stale GPS, save a shift snapshot, and take over as the incoming broker. Share either trainer exercise by link and use the debrief to review objectives and timed decisions. The route table describes the schematic map in text.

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
the unified app on a throwaway database and takes one delivery from request to delivered. GitHub Actions runs it on
every push (`.github/workflows/test.yml`). Tests never send real email or texts.

## Full-platform simulator and tests

Run `npm run simulator` to open the real Store, Broker, and Driver workspaces
against a fresh demo database at `http://127.0.0.1:3100/simulator/coverage.html`.
Pass another port with `npm run simulator -- 3101`. Sign in with the demo account
for each role listed on that page. The launcher binds to loopback, ignores the
repository's `.env`, and uses disposable uploads and SQLite data. Map tiles and
routing work offline, email and SMS delivery are disabled, and stopping the
process discards that server session.

| Check | How to run it | What it covers |
|---|---|---|
| Automated platform suite | `npm test` | Roles and team permissions, quoting and booking templates, dispatch, stops, proof, tracking and live events, issues, driver documents and alerts, notification delivery against stand-ins, finance and exports, backup and restore, and native preparation. |
| Real browser smoke test | `npm run test:browser` | Sign in and navigate every role workspace screen in Chromium, plus public tracking, simulator practice resume, and dispatch controls. Uses a temporary browser profile and a fresh simulator instance. |
| Guided manual checks | `/simulator/coverage.html` in the simulator | Repeatable steps for each role and operations area. |

The browser check finds a system Chromium or a cached Playwright Chromium
binary. Set `YYC_CHROMIUM` to an executable path when needed. The automated
checks use local provider fixtures. A staging release still needs live provider
checks and Android/iOS device tests for runtime permissions, camera capture,
background GPS, and lock-screen behavior.

## Install YYC on a phone

Open the YYC home page over HTTPS and choose **Install YYC** when the browser
offers installation. On iPhone and iPad, use **Share → Add to Home Screen**.
The installed app opens the workspace chooser. Use **Menu** in any signed-in
workspace for navigation and sign-out on narrow screens.

If the connection drops while YYC is open, the workspace keeps its sign-in and
shows a connection notice. Opening YYC offline shows a retry screen. Shipment
data and updates need a connection.

## Driver phone app (background GPS)

A web page stops sending GPS when the phone is locked. `mobile/driver/` wraps the driver app in a native shell
(Capacitor) with a background-location plugin, so tracking continues with the screen off, still only during an
active job. It loads the live driver site, so web changes need no app update. See `mobile/driver/README.md`.

## Layout

```
store-app/   workspace.js, frontend/ (index.html, main.js, views/)
driver-app/  workspace.js, frontend/
broker-app/  workspace.js, frontend/
shared/
  backend/   createApp.js, static.js, db/, migrations/, modules/
  frontend/  index.html (workspace chooser), js/, css/, assets/
  scripts/   migrate.js, seed.js
scripts/     start-all.js (startup, migrations, periodic backups)
data/        yyc.db
```

The role APIs live under `/store/api`, `/driver/api` and `/broker/api`.
Shared frontend assets live under `/shared/`. Public tracking links use `/t/<token>`.

## Backend modules (`shared/backend/modules/`)

Each module has `routes.js` (HTTP endpoints) and `service.js` (logic + database). Modules call
each other's services, never each other's routes. Each `workspace.js` selects the modules and actions available to its role.

| Module | Store app | Driver app | Broker app |
|---|---|---|---|
| `auth` — login, profile | login, register | login, register | login only |
| `shipments` — workflow (`policy.js`: who can do what) | create, `accept`, `cancel` | `accept-job`, `decline`, `pickup`, `deliver` | `quote`, `requote`, `offer` |
| `drivers` — approval | — | — | list, approve |
| `events` — history log | ✓ | ✓ | ✓ |
| `quotes` — quote history | price only | rate only | both |
| `issues` — problems | report | report | report, resolve |
| `tracking` — GPS, route, ETA | read | read + send own GPS | read + fleet |
| `photos` — proof photos | ✓ | ✓ | ✓ |
| `geo` — address search | ✓ | — | ✓ |
| `live` — live updates | ✓ | ✓ | ✓ |

## Deploy on Render with Docker

Create a Render Blueprint from this repository and select the branch containing
`render.yaml`. It provisions one paid Docker web service with a 1 GB persistent
disk for `/var/data/yyc.db` and `/var/data/uploads`.

- Open the service's `onrender.com` URL to choose a workspace. If using a custom
  domain, set `APP_PUBLIC_URL` to that HTTPS origin.
- For an existing deployment, update driver mobile builds to point
  `DRIVER_PUBLIC_URL` at the new `/driver/` URL.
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
| Store | http://localhost:10000/store/ |
| Driver | http://localhost:10000/driver/ |
| Broker | http://localhost:10000/broker/ |

The container uses the existing `data/yyc.db`, `data/uploads/`, and
`data/backups/`. Startup applies pending migrations. For an empty demo database,
run `docker compose exec yyc npm run seed` after the service is healthy.
An existing `.env` is optional. Compose supplies the local ports, URLs and
storage paths. Set `YYC_PORT` if port 10000 is in use.

Use `docker compose logs -f yyc` to view logs and `docker compose down`
to stop the stack. The local URLs work on the computer running Docker.
Use the Render HTTPS Driver URL for GPS tests from a separate phone.
